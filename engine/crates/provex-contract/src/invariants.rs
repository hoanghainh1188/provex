//! Invariants I1 to I12 of a Run Contract (`contracts/README.md` section 4), and the codes of the
//! rules A1 to A3 of the Engine API (section 7), which `engine_api.rs` checks.
//!
//! The TypeScript side is `contracts/src/invariants.mjs`; keep the order of the two tables
//! the same, because the first broken invariant is the one that is reported.

use crate::generated::{
    Action, ApprovalMode, DataClass, Environment, Hook, Interceptor, InterceptorOnFailure,
    ModelPolicyKind, RunContract, ToolGrantPermissionsItem,
};
use crate::timestamp::epoch_millis;
use serde_json::Value;
use sha2::{Digest, Sha256};

const MAX_LIFE_MS: i64 = 24 * 3600 * 1000;

/// The code of an invariant in `contracts/README.md` sections 4 and 7.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Invariant {
    /// Sets are sorted and unique.
    I1,
    /// Keyed lists are sorted by key.
    I2,
    /// The fingerprint is the hash of its components.
    I3,
    /// Register tools, grants and the fingerprint agree.
    I4,
    /// Knowledge is set exactly when a grant can search it.
    I5,
    /// Every action has one mode.
    I6,
    /// Merge and deploy are never automatic in prod.
    I7,
    /// No interceptor fails open in prod.
    I8,
    /// The model of the fingerprint is allowed.
    I9,
    /// Every allowed model has an allowed prefix.
    I10,
    /// Restricted data stays on local models.
    I11,
    /// The contract is valid for at most 24 hours.
    I12,
    /// The events of a poll have consecutive numbers.
    A1,
    /// Keyed lists of the Engine API are sorted and unique.
    A2,
    /// Only a running engine asks for a step.
    A3,
}

impl Invariant {
    /// The code as the README and the fixtures write it, e.g. `I3`.
    #[must_use]
    pub const fn code(self) -> &'static str {
        match self {
            Self::I1 => "I1",
            Self::I2 => "I2",
            Self::I3 => "I3",
            Self::I4 => "I4",
            Self::I5 => "I5",
            Self::I6 => "I6",
            Self::I7 => "I7",
            Self::I8 => "I8",
            Self::I9 => "I9",
            Self::I10 => "I10",
            Self::I11 => "I11",
            Self::I12 => "I12",
            Self::A1 => "A1",
            Self::A2 => "A2",
            Self::A3 => "A3",
        }
    }
}

type Holds = fn(&RunContract) -> bool;

/// How an invariant is checked.
enum Check {
    /// On the parsed contract.
    Contract(Holds),
    /// On the original JSON of `fingerprint_components` as well.
    Fingerprint,
}

/// In the order they are checked.
const INVARIANTS: [(Invariant, Check); 12] = [
    (Invariant::I1, Check::Contract(sets_are_sorted)),
    (Invariant::I2, Check::Contract(keyed_lists_are_sorted)),
    (Invariant::I3, Check::Fingerprint),
    (Invariant::I4, Check::Contract(grants_match_tools)),
    (Invariant::I5, Check::Contract(knowledge_matches_grants)),
    (Invariant::I6, Check::Contract(every_action_has_one_mode)),
    (Invariant::I7, Check::Contract(prod_delivery_is_not_auto)),
    (Invariant::I8, Check::Contract(prod_fails_closed)),
    (Invariant::I9, Check::Contract(fingerprint_model_is_allowed)),
    (Invariant::I10, Check::Contract(models_match_prefixes)),
    (Invariant::I11, Check::Contract(restricted_data_stays_local)),
    (Invariant::I12, Check::Contract(is_short_lived)),
];

/// Checks I1 to I12 and returns the first one that does not hold.
///
/// The contract must already have passed the schema. `components` is the original JSON of its
/// `fingerprint_components`: I3 hashes what the control plane hashed, not what the generated types
/// would write.
pub(crate) fn check_invariants(
    contract: &RunContract,
    components: &Value,
) -> Result<(), Invariant> {
    INVARIANTS
        .iter()
        .find(|(_, check)| match check {
            Check::Contract(holds) => !holds(contract),
            Check::Fingerprint => !fingerprint_matches(contract, components),
        })
        .map_or(Ok(()), |(invariant, _)| Err(*invariant))
}

/// Strictly ascending, so also unique. Every key is ASCII, so byte order is also the UTF-16 order
/// that JavaScript compares by.
pub(crate) fn ascending<K: Ord>(keys: impl IntoIterator<Item = K>) -> bool {
    keys.into_iter().is_sorted_by(|a, b| a < b)
}

fn sets_are_sorted(c: &RunContract) -> bool {
    ascending(c.allowed_tools.iter().map(|t| t.as_str()))
        && ascending(c.allowed_models.iter().map(|m| m.as_str()))
        && ascending(c.egress_allowlist.iter().map(|h| h.as_str()))
        && c.tool_grants.iter().all(|g| {
            ascending(g.permissions.iter().map(ToString::to_string))
                && ascending(g.backing_services.iter().map(|s| s.as_str()))
        })
}

fn keyed_lists_are_sorted(c: &RunContract) -> bool {
    let components = &c.agent.fingerprint_components;
    let modes = &c.governance.action_modes;
    ascending(c.tool_grants.iter().map(|g| g.tool_key.as_str()))
        && ascending(components.skills.iter().map(|s| s.skill_key.as_str()))
        && ascending(components.tools.iter().map(|t| t.tool_key.as_str()))
        && c.knowledge
            .as_ref()
            .is_none_or(|k| ascending(k.collections.iter().map(|x| x.collection_id.as_str())))
        && ascending(modes.iter().map(|a| a.action.to_string()))
        && ascending(c.interceptors.iter().map(chain_position))
}

fn chain_position(i: &Interceptor) -> (u8, i64) {
    let hook = match i.hook {
        Hook::PreLlm => 0,
        Hook::DuringLlm => 1,
        Hook::PostLlm => 2,
        Hook::PreTool => 3,
        Hook::PostTool => 4,
    };
    (hook, i.order)
}

fn fingerprint_matches(c: &RunContract, components: &Value) -> bool {
    fingerprint(components).is_ok_and(|f| f == c.agent.fingerprint.as_str())
}

/// The SHA-256, in hex, of the RFC 8785 canonical JSON of the components.
fn fingerprint(components: &Value) -> Result<String, serde_json::Error> {
    let canonical = serde_json_canonicalizer::to_vec(components)?;
    Ok(Sha256::digest(&canonical)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect())
}

fn grants_match_tools(c: &RunContract) -> bool {
    let registered = c
        .allowed_tools
        .iter()
        .filter_map(|t| t.strip_prefix("tool:"));
    let pinned = &c.agent.fingerprint_components.tools;
    registered.eq(c.tool_grants.iter().map(|g| g.tool_key.as_str()))
        && c.tool_grants.iter().all(|g| {
            pinned
                .iter()
                .any(|t| t.tool_key == g.tool_key && t.image_digest == g.image_digest)
        })
}

fn knowledge_matches_grants(c: &RunContract) -> bool {
    let search = ToolGrantPermissionsItem::SearchKnowledge;
    let searches = c
        .tool_grants
        .iter()
        .any(|g| g.permissions.contains(&search));
    searches == c.knowledge.is_some()
}

fn every_action_has_one_mode(c: &RunContract) -> bool {
    let modes = &c.governance.action_modes;
    let all = [
        Action::Deploy,
        Action::Merge,
        Action::OpenPr,
        Action::PostComment,
        Action::PushBranch,
    ];
    // The type holds exactly five entries, so five different actions leave no room for a repeat.
    all.iter().all(|a| modes.iter().any(|m| m.action == *a))
}

fn prod_delivery_is_not_auto(c: &RunContract) -> bool {
    c.governance.environment != Environment::Prod
        || !c.governance.action_modes.iter().any(|m| {
            matches!(m.action, Action::Merge | Action::Deploy) && m.mode == ApprovalMode::Auto
        })
}

/// The trust-tier half of I8 is checked by the control plane when it issues the contract.
fn prod_fails_closed(c: &RunContract) -> bool {
    c.governance.environment != Environment::Prod
        || !c
            .interceptors
            .iter()
            .any(|i| i.on_failure == InterceptorOnFailure::FailOpen)
}

fn fingerprint_model_is_allowed(c: &RunContract) -> bool {
    c.allowed_models
        .contains(&c.agent.fingerprint_components.model_ref)
}

fn models_match_prefixes(c: &RunContract) -> bool {
    let prefixes = &c.model_policy.prefixes;
    c.model_policy.kind != ModelPolicyKind::AllowedPrefixes
        || c.allowed_models
            .iter()
            .all(|m| prefixes.iter().any(|p| m.starts_with(p.as_str())))
}

fn restricted_data_stays_local(c: &RunContract) -> bool {
    c.governance.data_class != DataClass::Restricted
        || c.model_policy.kind == ModelPolicyKind::LocalOnly
}

fn is_short_lived(c: &RunContract) -> bool {
    match (epoch_millis(&c.issued_at), epoch_millis(&c.expires_at)) {
        (Some(issued), Some(expires)) => (1..=MAX_LIFE_MS).contains(&(expires - issued)),
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn valid_contract() -> RunContract {
        crate::parse_contract(include_bytes!(
            "../../../../contracts/fixtures/valid/contract-dev-knowledge.json"
        ))
        .expect("valid fixture")
    }

    #[test]
    fn the_table_holds_i1_to_i12_in_order() {
        let codes: Vec<_> = INVARIANTS.iter().map(|(i, _)| i.code()).collect();
        let expected: Vec<_> = (1..=12).map(|n| format!("I{n}")).collect();
        assert_eq!(codes, expected);
    }

    /// The control plane hashed the JSON it wrote, so I3 must not depend on how the generated types
    /// would write it again.
    #[test]
    fn i3_hashes_the_original_json() {
        let contract = valid_contract();
        let mut components =
            serde_json::to_value(&contract.agent.fingerprint_components).expect("serialize");
        assert_eq!(check_invariants(&contract, &components), Ok(()));
        components["field_the_types_would_drop"] = serde_json::Value::Null;
        assert_eq!(check_invariants(&contract, &components), Err(Invariant::I3));
    }

    /// The platform computes the same fingerprints when it issues a contract (ADR-C07 D7).
    #[test]
    fn i3_gives_the_shared_fingerprints() {
        let cases: Vec<Value> = serde_json::from_slice(include_bytes!(
            "../../../../contracts/fixtures/fingerprint/components.json"
        ))
        .expect("fixture");
        let mut seen = std::collections::BTreeSet::new();
        for case in &cases {
            let computed = fingerprint(&case["components"]).expect("canonical JSON");
            assert_eq!(case["fingerprint"], computed, "{}", case["name"]);
            assert!(seen.insert(computed), "{} changes nothing", case["name"]);
        }
        assert_eq!(seen.len(), 6);
    }

    /// The schema and I2 refuse every contract that breaks I6, so no fixture can show it.
    #[test]
    fn i6_alone_refuses_a_repeated_action() {
        let mut contract = valid_contract();
        assert!(every_action_has_one_mode(&contract));
        contract.governance.action_modes[1].action = Action::Deploy;
        assert!(!every_action_has_one_mode(&contract));
    }
}
