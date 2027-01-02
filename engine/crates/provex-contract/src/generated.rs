// Generated from contracts/schema by `just gen-contracts`. Do not edit.
///An action of a run that leaves the sandbox. Delivery actions (merge, deploy) are listed so the engine knows the mode the control plane will apply; the engine never performs them itself.
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum Action {
    #[serde(rename = "push_branch")]
    PushBranch,
    #[serde(rename = "open_pr")]
    OpenPr,
    #[serde(rename = "post_comment")]
    PostComment,
    #[serde(rename = "merge")]
    Merge,
    #[serde(rename = "deploy")]
    Deploy,
}
impl ::std::convert::TryFrom<&str> for Action {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for Action {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for Action {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::PushBranch => f.write_str("push_branch"),
            Self::OpenPr => f.write_str("open_pr"),
            Self::PostComment => f.write_str("post_comment"),
            Self::Merge => f.write_str("merge"),
            Self::Deploy => f.write_str("deploy"),
        }
    }
}
impl ::std::str::FromStr for Action {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "push_branch" => Ok(Self::PushBranch),
            "open_pr" => Ok(Self::OpenPr),
            "post_comment" => Ok(Self::PostComment),
            "merge" => Ok(Self::Merge),
            "deploy" => Ok(Self::Deploy),
            _ => Err("invalid value".into()),
        }
    }
}
///`ActionExecutedPayload`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
#[serde(deny_unknown_fields)]
pub struct ActionExecutedPayload {
    pub action: Action,
    pub outcome: ActionExecutedPayloadOutcome,
    #[serde(
        default,
        deserialize_with = "::json_serde::deserialize_some",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub reason: ::std::option::Option<Code>,
}
///`ActionExecutedPayloadOutcome`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum ActionExecutedPayloadOutcome {
    #[serde(rename = "done")]
    Done,
    #[serde(rename = "failed")]
    Failed,
}
impl ::std::convert::TryFrom<&str> for ActionExecutedPayloadOutcome {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for ActionExecutedPayloadOutcome {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for ActionExecutedPayloadOutcome {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Done => f.write_str("done"),
            Self::Failed => f.write_str("failed"),
        }
    }
}
impl ::std::str::FromStr for ActionExecutedPayloadOutcome {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "done" => Ok(Self::Done),
            "failed" => Ok(Self::Failed),
            _ => Err("invalid value".into()),
        }
    }
}
///`ActionMode`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
#[serde(deny_unknown_fields)]
pub struct ActionMode {
    pub action: Action,
    ///Minutes a person has to block an hotl action. Set for hotl only.
    #[serde(deserialize_with = "::std::option::Option::deserialize")]
    pub block_window_min: ::std::option::Option<::std::num::NonZeroU64>,
    pub mode: ApprovalMode,
}
///`ActionRequestedPayload`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
#[serde(deny_unknown_fields)]
pub struct ActionRequestedPayload {
    pub action: Action,
    #[serde(
        default,
        deserialize_with = "::json_serde::deserialize_some",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub approval_id: ::std::option::Option<Uuid>,
    pub mode: ApprovalMode,
}
///`Agent`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
#[serde(deny_unknown_fields)]
pub struct Agent {
    ///The runtime that drives the run. provex-engine is the Rust engine (formerly aegis-code).
    pub adapter: AgentAdapter,
    pub agent_id: Uuid,
    pub agent_version: VersionLabel,
    ///SHA-256 of the RFC 8785 canonical JSON of fingerprint_components. The engine recomputes it and refuses a mismatch.
    pub fingerprint: Sha256,
    pub fingerprint_components: FingerprintComponents,
    pub trust_tier: AgentTrustTier,
}
///The runtime that drives the run. provex-engine is the Rust engine (formerly aegis-code).
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum AgentAdapter {
    #[serde(rename = "provex-engine")]
    ProvexEngine,
    #[serde(rename = "openhands")]
    Openhands,
    #[serde(rename = "opencode")]
    Opencode,
}
impl ::std::convert::TryFrom<&str> for AgentAdapter {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for AgentAdapter {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for AgentAdapter {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::ProvexEngine => f.write_str("provex-engine"),
            Self::Openhands => f.write_str("openhands"),
            Self::Opencode => f.write_str("opencode"),
        }
    }
}
impl ::std::str::FromStr for AgentAdapter {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "provex-engine" => Ok(Self::ProvexEngine),
            "openhands" => Ok(Self::Openhands),
            "opencode" => Ok(Self::Opencode),
            _ => Err("invalid value".into()),
        }
    }
}
///`AgentFailedPayload`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
#[serde(deny_unknown_fields)]
pub struct AgentFailedPayload {
    ///What the engine counted for the whole run, rounded up. Only the engine sends it, and only when it knows it.
    #[serde(
        default,
        deserialize_with = "::json_serde::deserialize_some",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub cost_usd: ::std::option::Option<Usd>,
    pub reason: Code,
}
///`AgentFinishedPayload`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
#[serde(deny_unknown_fields)]
pub struct AgentFinishedPayload {
    pub changed_files: Count,
    pub cost_usd: Usd,
    pub input_tokens: Count,
    pub iterations: Count,
    pub output_tokens: Count,
}
///`AgentStoppedPayload`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
#[serde(deny_unknown_fields)]
pub struct AgentStoppedPayload {
    ///What the engine counted for the whole run, rounded up. Only the engine sends it, and only when it knows it.
    #[serde(
        default,
        deserialize_with = "::json_serde::deserialize_some",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub cost_usd: ::std::option::Option<Usd>,
    pub method: AgentStoppedPayloadMethod,
    pub reason: AgentStoppedPayloadReason,
}
///`AgentStoppedPayloadMethod`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum AgentStoppedPayloadMethod {
    #[serde(rename = "graceful")]
    Graceful,
    #[serde(rename = "forced")]
    Forced,
}
impl ::std::convert::TryFrom<&str> for AgentStoppedPayloadMethod {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for AgentStoppedPayloadMethod {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for AgentStoppedPayloadMethod {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Graceful => f.write_str("graceful"),
            Self::Forced => f.write_str("forced"),
        }
    }
}
impl ::std::str::FromStr for AgentStoppedPayloadMethod {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "graceful" => Ok(Self::Graceful),
            "forced" => Ok(Self::Forced),
            _ => Err("invalid value".into()),
        }
    }
}
///`AgentStoppedPayloadReason`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum AgentStoppedPayloadReason {
    #[serde(rename = "kill")]
    Kill,
    #[serde(rename = "budget")]
    Budget,
    #[serde(rename = "duration")]
    Duration,
    #[serde(rename = "iterations")]
    Iterations,
    #[serde(rename = "loop")]
    Loop,
    #[serde(rename = "interceptor_denied")]
    InterceptorDenied,
}
impl ::std::convert::TryFrom<&str> for AgentStoppedPayloadReason {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for AgentStoppedPayloadReason {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for AgentStoppedPayloadReason {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Kill => f.write_str("kill"),
            Self::Budget => f.write_str("budget"),
            Self::Duration => f.write_str("duration"),
            Self::Iterations => f.write_str("iterations"),
            Self::Loop => f.write_str("loop"),
            Self::InterceptorDenied => f.write_str("interceptor_denied"),
        }
    }
}
impl ::std::str::FromStr for AgentStoppedPayloadReason {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "kill" => Ok(Self::Kill),
            "budget" => Ok(Self::Budget),
            "duration" => Ok(Self::Duration),
            "iterations" => Ok(Self::Iterations),
            "loop" => Ok(Self::Loop),
            "interceptor_denied" => Ok(Self::InterceptorDenied),
            _ => Err("invalid value".into()),
        }
    }
}
///`AgentTrustTier`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum AgentTrustTier {
    #[serde(rename = "first_party")]
    FirstParty,
    #[serde(rename = "internal_verified")]
    InternalVerified,
    #[serde(rename = "experimental")]
    Experimental,
}
impl ::std::convert::TryFrom<&str> for AgentTrustTier {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for AgentTrustTier {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for AgentTrustTier {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::FirstParty => f.write_str("first_party"),
            Self::InternalVerified => f.write_str("internal_verified"),
            Self::Experimental => f.write_str("experimental"),
        }
    }
}
impl ::std::str::FromStr for AgentTrustTier {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "first_party" => Ok(Self::FirstParty),
            "internal_verified" => Ok(Self::InternalVerified),
            "experimental" => Ok(Self::Experimental),
            _ => Err("invalid value".into()),
        }
    }
}
///`ApprovalDecidedPayload`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
#[serde(deny_unknown_fields)]
pub struct ApprovalDecidedPayload {
    pub action: Action,
    pub approval_id: Uuid,
    pub approvals: Count,
    pub decision: ApprovalDecidedPayloadDecision,
}
///`ApprovalDecidedPayloadDecision`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum ApprovalDecidedPayloadDecision {
    #[serde(rename = "approved")]
    Approved,
    #[serde(rename = "rejected")]
    Rejected,
    #[serde(rename = "blocked")]
    Blocked,
    #[serde(rename = "expired")]
    Expired,
    #[serde(rename = "withdrawn")]
    Withdrawn,
}
impl ::std::convert::TryFrom<&str> for ApprovalDecidedPayloadDecision {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for ApprovalDecidedPayloadDecision {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for ApprovalDecidedPayloadDecision {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Approved => f.write_str("approved"),
            Self::Rejected => f.write_str("rejected"),
            Self::Blocked => f.write_str("blocked"),
            Self::Expired => f.write_str("expired"),
            Self::Withdrawn => f.write_str("withdrawn"),
        }
    }
}
impl ::std::str::FromStr for ApprovalDecidedPayloadDecision {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "approved" => Ok(Self::Approved),
            "rejected" => Ok(Self::Rejected),
            "blocked" => Ok(Self::Blocked),
            "expired" => Ok(Self::Expired),
            "withdrawn" => Ok(Self::Withdrawn),
            _ => Err("invalid value".into()),
        }
    }
}
///`ApprovalMode`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum ApprovalMode {
    #[serde(rename = "auto")]
    Auto,
    #[serde(rename = "hotl")]
    Hotl,
    #[serde(rename = "hitl")]
    Hitl,
    #[serde(rename = "dual")]
    Dual,
    #[serde(rename = "forbidden")]
    Forbidden,
}
impl ::std::convert::TryFrom<&str> for ApprovalMode {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for ApprovalMode {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for ApprovalMode {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Auto => f.write_str("auto"),
            Self::Hotl => f.write_str("hotl"),
            Self::Hitl => f.write_str("hitl"),
            Self::Dual => f.write_str("dual"),
            Self::Forbidden => f.write_str("forbidden"),
        }
    }
}
impl ::std::str::FromStr for ApprovalMode {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "auto" => Ok(Self::Auto),
            "hotl" => Ok(Self::Hotl),
            "hitl" => Ok(Self::Hitl),
            "dual" => Ok(Self::Dual),
            "forbidden" => Ok(Self::Forbidden),
            _ => Err("invalid value".into()),
        }
    }
}
///`BudgetWarningPayload`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
#[serde(deny_unknown_fields)]
pub struct BudgetWarningPayload {
    pub max_budget_usd: PositiveUsd,
    pub percent: Count,
    pub spend_usd: Usd,
}
///A short machine code such as 'expired' or 'G5'.
#[derive(::serde::Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct Code(::std::string::String);
impl ::std::ops::Deref for Code {
    type Target = ::std::string::String;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}
impl ::std::convert::From<Code> for ::std::string::String {
    fn from(value: Code) -> Self {
        value.0
    }
}
impl ::std::convert::TryFrom<&str> for Code {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        static PATTERN: ::std::sync::LazyLock<::regress::Regex> = ::std::sync::LazyLock::new(||
        {
            ::regress::Regex::with_flags("^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$", "u")
                .unwrap()
        });
        if PATTERN.find(value).is_none() {
            return Err(
                "doesn't match pattern \"^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$\"".into(),
            );
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<::std::string::String> for Code {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value.as_str())
    }
}
impl ::std::fmt::Display for Code {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        self.0.fmt(f)
    }
}
impl ::std::str::FromStr for Code {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value)
    }
}
impl<'de> ::serde::Deserialize<'de> for Code {
    fn deserialize<D>(deserializer: D) -> ::std::result::Result<Self, D::Error>
    where
        D: ::serde::Deserializer<'de>,
    {
        ::std::convert::TryFrom::try_from(
                ::std::string::String::deserialize(deserializer)?,
            )
            .map_err(|e: self::error::ConversionError| {
                <D::Error as ::serde::de::Error>::custom(e.to_string())
            })
    }
}
///`ContractAcceptedPayload`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
#[serde(deny_unknown_fields)]
pub struct ContractAcceptedPayload {
    pub contract_sha256: Sha256,
    pub key_version: PositiveInt,
}
///`ContractRejectedPayload`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
#[serde(deny_unknown_fields)]
pub struct ContractRejectedPayload {
    pub reason: ContractRejectedPayloadReason,
}
///`ContractRejectedPayloadReason`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum ContractRejectedPayloadReason {
    #[serde(rename = "malformed")]
    Malformed,
    #[serde(rename = "schema_unsupported")]
    SchemaUnsupported,
    #[serde(rename = "bad_signature")]
    BadSignature,
    #[serde(rename = "unknown_contract")]
    UnknownContract,
    #[serde(rename = "mismatch")]
    Mismatch,
    #[serde(rename = "fingerprint_mismatch")]
    FingerprintMismatch,
    #[serde(rename = "not_yet_valid")]
    NotYetValid,
    #[serde(rename = "expired")]
    Expired,
    #[serde(rename = "revoked")]
    Revoked,
    #[serde(rename = "run_not_startable")]
    RunNotStartable,
    #[serde(rename = "tool_not_enforceable")]
    ToolNotEnforceable,
    #[serde(rename = "folder_not_enforceable")]
    FolderNotEnforceable,
    #[serde(rename = "interceptor_not_enforceable")]
    InterceptorNotEnforceable,
    #[serde(rename = "egress_not_enforceable")]
    EgressNotEnforceable,
}
impl ::std::convert::TryFrom<&str> for ContractRejectedPayloadReason {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for ContractRejectedPayloadReason {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for ContractRejectedPayloadReason {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Malformed => f.write_str("malformed"),
            Self::SchemaUnsupported => f.write_str("schema_unsupported"),
            Self::BadSignature => f.write_str("bad_signature"),
            Self::UnknownContract => f.write_str("unknown_contract"),
            Self::Mismatch => f.write_str("mismatch"),
            Self::FingerprintMismatch => f.write_str("fingerprint_mismatch"),
            Self::NotYetValid => f.write_str("not_yet_valid"),
            Self::Expired => f.write_str("expired"),
            Self::Revoked => f.write_str("revoked"),
            Self::RunNotStartable => f.write_str("run_not_startable"),
            Self::ToolNotEnforceable => f.write_str("tool_not_enforceable"),
            Self::FolderNotEnforceable => f.write_str("folder_not_enforceable"),
            Self::InterceptorNotEnforceable => f.write_str("interceptor_not_enforceable"),
            Self::EgressNotEnforceable => f.write_str("egress_not_enforceable"),
        }
    }
}
impl ::std::str::FromStr for ContractRejectedPayloadReason {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "malformed" => Ok(Self::Malformed),
            "schema_unsupported" => Ok(Self::SchemaUnsupported),
            "bad_signature" => Ok(Self::BadSignature),
            "unknown_contract" => Ok(Self::UnknownContract),
            "mismatch" => Ok(Self::Mismatch),
            "fingerprint_mismatch" => Ok(Self::FingerprintMismatch),
            "not_yet_valid" => Ok(Self::NotYetValid),
            "expired" => Ok(Self::Expired),
            "revoked" => Ok(Self::Revoked),
            "run_not_startable" => Ok(Self::RunNotStartable),
            "tool_not_enforceable" => Ok(Self::ToolNotEnforceable),
            "folder_not_enforceable" => Ok(Self::FolderNotEnforceable),
            "interceptor_not_enforceable" => Ok(Self::InterceptorNotEnforceable),
            "egress_not_enforceable" => Ok(Self::EgressNotEnforceable),
            _ => Err("invalid value".into()),
        }
    }
}
///`Count`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Default,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
#[serde(transparent)]
pub struct Count(pub i64);
impl ::std::ops::Deref for Count {
    type Target = i64;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}
impl ::std::convert::From<Count> for i64 {
    fn from(value: Count) -> Self {
        value.0
    }
}
impl ::std::convert::From<i64> for Count {
    fn from(value: i64) -> Self {
        Self(value)
    }
}
impl ::std::fmt::Display for Count {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        self.0.fmt(f)
    }
}
impl ::std::str::FromStr for Count {
    type Err = <i64 as ::std::str::FromStr>::Err;
    fn from_str(value: &str) -> ::std::result::Result<Self, Self::Err> {
        Ok(Self(value.parse()?))
    }
}
///`DataClass`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum DataClass {
    #[serde(rename = "public")]
    Public,
    #[serde(rename = "internal")]
    Internal,
    #[serde(rename = "confidential")]
    Confidential,
    #[serde(rename = "restricted")]
    Restricted,
}
impl ::std::convert::TryFrom<&str> for DataClass {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for DataClass {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for DataClass {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Public => f.write_str("public"),
            Self::Internal => f.write_str("internal"),
            Self::Confidential => f.write_str("confidential"),
            Self::Restricted => f.write_str("restricted"),
        }
    }
}
impl ::std::str::FromStr for DataClass {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "public" => Ok(Self::Public),
            "internal" => Ok(Self::Internal),
            "confidential" => Ok(Self::Confidential),
            "restricted" => Ok(Self::Restricted),
            _ => Err("invalid value".into()),
        }
    }
}
///`EngineStartedPayload`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
#[serde(deny_unknown_fields)]
pub struct EngineStartedPayload {
    pub agent_fingerprint: Sha256,
    pub engine_version: VersionLabel,
    pub max_duration_min: PositiveInt,
    pub max_iterations: PositiveInt,
}
///One environment variable. The runner allows known names only.
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
#[serde(deny_unknown_fields)]
pub struct EnvVar {
    pub name: EnvVarName,
    pub value: EnvVarValue,
}
///`EnvVarName`
#[derive(::serde::Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct EnvVarName(::std::string::String);
impl ::std::ops::Deref for EnvVarName {
    type Target = ::std::string::String;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}
impl ::std::convert::From<EnvVarName> for ::std::string::String {
    fn from(value: EnvVarName) -> Self {
        value.0
    }
}
impl ::std::convert::TryFrom<&str> for EnvVarName {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        static PATTERN: ::std::sync::LazyLock<::regress::Regex> = ::std::sync::LazyLock::new(||
        {
            ::regress::Regex::with_flags("^[A-Za-z_][A-Za-z0-9_]{0,127}$", "u").unwrap()
        });
        if PATTERN.find(value).is_none() {
            return Err(
                "doesn't match pattern \"^[A-Za-z_][A-Za-z0-9_]{0,127}$\"".into(),
            );
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<::std::string::String> for EnvVarName {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value.as_str())
    }
}
impl ::std::fmt::Display for EnvVarName {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        self.0.fmt(f)
    }
}
impl ::std::str::FromStr for EnvVarName {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value)
    }
}
impl<'de> ::serde::Deserialize<'de> for EnvVarName {
    fn deserialize<D>(deserializer: D) -> ::std::result::Result<Self, D::Error>
    where
        D: ::serde::Deserializer<'de>,
    {
        ::std::convert::TryFrom::try_from(
                ::std::string::String::deserialize(deserializer)?,
            )
            .map_err(|e: self::error::ConversionError| {
                <D::Error as ::serde::de::Error>::custom(e.to_string())
            })
    }
}
///`EnvVarValue`
#[derive(::serde::Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct EnvVarValue(::std::string::String);
impl ::std::ops::Deref for EnvVarValue {
    type Target = ::std::string::String;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}
impl ::std::convert::From<EnvVarValue> for ::std::string::String {
    fn from(value: EnvVarValue) -> Self {
        value.0
    }
}
impl ::std::convert::TryFrom<&str> for EnvVarValue {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        if value.chars().count() > 4096usize {
            return Err("longer than 4096 characters".into());
        }
        static PATTERN: ::std::sync::LazyLock<::regress::Regex> = ::std::sync::LazyLock::new(||
        { ::regress::Regex::with_flags("^[^\\u0000]*$", "u").unwrap() });
        if PATTERN.find(value).is_none() {
            return Err("doesn't match pattern \"^[^\\u0000]*$\"".into());
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<::std::string::String> for EnvVarValue {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value.as_str())
    }
}
impl ::std::fmt::Display for EnvVarValue {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        self.0.fmt(f)
    }
}
impl ::std::str::FromStr for EnvVarValue {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value)
    }
}
impl<'de> ::serde::Deserialize<'de> for EnvVarValue {
    fn deserialize<D>(deserializer: D) -> ::std::result::Result<Self, D::Error>
    where
        D: ::serde::Deserializer<'de>,
    {
        ::std::convert::TryFrom::try_from(
                ::std::string::String::deserialize(deserializer)?,
            )
            .map_err(|e: self::error::ConversionError| {
                <D::Error as ::serde::de::Error>::custom(e.to_string())
            })
    }
}
///What the control plane hands to the engine.
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
#[serde(deny_unknown_fields)]
pub struct Envelope {
    pub contract: RunContract,
    ///OpenBao Transit Ed25519 signature 'vault:v<N>:<base64>'; N is the key version.
    pub signature: EnvelopeSignature,
}
///OpenBao Transit Ed25519 signature 'vault:v<N>:<base64>'; N is the key version.
#[derive(::serde::Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct EnvelopeSignature(::std::string::String);
impl ::std::ops::Deref for EnvelopeSignature {
    type Target = ::std::string::String;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}
impl ::std::convert::From<EnvelopeSignature> for ::std::string::String {
    fn from(value: EnvelopeSignature) -> Self {
        value.0
    }
}
impl ::std::convert::TryFrom<&str> for EnvelopeSignature {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        if value.chars().count() > 512usize {
            return Err("longer than 512 characters".into());
        }
        static PATTERN: ::std::sync::LazyLock<::regress::Regex> = ::std::sync::LazyLock::new(||
        {
            ::regress::Regex::with_flags(
                    "^vault:v[1-9][0-9]{0,8}:[A-Za-z0-9+/]+={0,2}$",
                    "u",
                )
                .unwrap()
        });
        if PATTERN.find(value).is_none() {
            return Err(
                "doesn't match pattern \"^vault:v[1-9][0-9]{0,8}:[A-Za-z0-9+/]+={0,2}$\""
                    .into(),
            );
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<::std::string::String> for EnvelopeSignature {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value.as_str())
    }
}
impl ::std::fmt::Display for EnvelopeSignature {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        self.0.fmt(f)
    }
}
impl ::std::str::FromStr for EnvelopeSignature {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value)
    }
}
impl<'de> ::serde::Deserialize<'de> for EnvelopeSignature {
    fn deserialize<D>(deserializer: D) -> ::std::result::Result<Self, D::Error>
    where
        D: ::serde::Deserializer<'de>,
    {
        ::std::convert::TryFrom::try_from(
                ::std::string::String::deserialize(deserializer)?,
            )
            .map_err(|e: self::error::ConversionError| {
                <D::Error as ::serde::de::Error>::custom(e.to_string())
            })
    }
}
///`Environment`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum Environment {
    #[serde(rename = "dev")]
    Dev,
    #[serde(rename = "staging")]
    Staging,
    #[serde(rename = "prod")]
    Prod,
}
impl ::std::convert::TryFrom<&str> for Environment {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for Environment {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for Environment {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Dev => f.write_str("dev"),
            Self::Staging => f.write_str("staging"),
            Self::Prod => f.write_str("prod"),
        }
    }
}
impl ::std::str::FromStr for Environment {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "dev" => Ok(Self::Dev),
            "staging" => Ok(Self::Staging),
            "prod" => Ok(Self::Prod),
            _ => Err("invalid value".into()),
        }
    }
}
///`EventSource`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum EventSource {
    #[serde(rename = "control")]
    Control,
    #[serde(rename = "runner")]
    Runner,
    #[serde(rename = "engine")]
    Engine,
    #[serde(rename = "model_gateway")]
    ModelGateway,
    #[serde(rename = "tool_gateway")]
    ToolGateway,
    #[serde(rename = "interceptor")]
    Interceptor,
}
impl ::std::convert::TryFrom<&str> for EventSource {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for EventSource {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for EventSource {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Control => f.write_str("control"),
            Self::Runner => f.write_str("runner"),
            Self::Engine => f.write_str("engine"),
            Self::ModelGateway => f.write_str("model_gateway"),
            Self::ToolGateway => f.write_str("tool_gateway"),
            Self::Interceptor => f.write_str("interceptor"),
        }
    }
}
impl ::std::str::FromStr for EventSource {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "control" => Ok(Self::Control),
            "runner" => Ok(Self::Runner),
            "engine" => Ok(Self::Engine),
            "model_gateway" => Ok(Self::ModelGateway),
            "tool_gateway" => Ok(Self::ToolGateway),
            "interceptor" => Ok(Self::Interceptor),
            _ => Err("invalid value".into()),
        }
    }
}
///`FingerprintComponents`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
#[serde(deny_unknown_fields)]
pub struct FingerprintComponents {
    pub instructions_sha256: Sha256,
    pub model_ref: Model,
    #[serde(deserialize_with = "::std::option::Option::deserialize")]
    pub root_instructions_sha256: ::std::option::Option<Sha256>,
    pub runtime_image_digest: ImageDigest,
    ///Sorted by skill_key.
    pub skills: ::std::vec::Vec<FingerprintComponentsSkillsItem>,
    ///Sorted by tool_key.
    pub tools: ::std::vec::Vec<FingerprintComponentsToolsItem>,
}
///`FingerprintComponentsSkillsItem`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
#[serde(deny_unknown_fields)]
pub struct FingerprintComponentsSkillsItem {
    pub sha256: Sha256,
    pub skill_key: Key,
    pub skill_version: VersionLabel,
}
///`FingerprintComponentsToolsItem`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
#[serde(deny_unknown_fields)]
pub struct FingerprintComponentsToolsItem {
    pub image_digest: ImageDigest,
    pub tool_key: Key,
    pub tool_version: VersionLabel,
}
///`Gate`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum Gate {
    G1,
    G2,
    G3,
    G4,
    G5,
    G6,
    G7,
    G8,
}
impl ::std::convert::TryFrom<&str> for Gate {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for Gate {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for Gate {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::G1 => f.write_str("G1"),
            Self::G2 => f.write_str("G2"),
            Self::G3 => f.write_str("G3"),
            Self::G4 => f.write_str("G4"),
            Self::G5 => f.write_str("G5"),
            Self::G6 => f.write_str("G6"),
            Self::G7 => f.write_str("G7"),
            Self::G8 => f.write_str("G8"),
        }
    }
}
impl ::std::str::FromStr for Gate {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "G1" => Ok(Self::G1),
            "G2" => Ok(Self::G2),
            "G3" => Ok(Self::G3),
            "G4" => Ok(Self::G4),
            "G5" => Ok(Self::G5),
            "G6" => Ok(Self::G6),
            "G7" => Ok(Self::G7),
            "G8" => Ok(Self::G8),
            _ => Err("invalid value".into()),
        }
    }
}
///`GateEvaluatedPayload`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
#[serde(deny_unknown_fields)]
pub struct GateEvaluatedPayload {
    pub findings: Count,
    pub gate: Gate,
    pub policy_sha256: Sha256,
    pub result: GateEvaluatedPayloadResult,
}
///`GateEvaluatedPayloadResult`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum GateEvaluatedPayloadResult {
    #[serde(rename = "pass")]
    Pass,
    #[serde(rename = "fail")]
    Fail,
    #[serde(rename = "escalate")]
    Escalate,
}
impl ::std::convert::TryFrom<&str> for GateEvaluatedPayloadResult {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for GateEvaluatedPayloadResult {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for GateEvaluatedPayloadResult {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Pass => f.write_str("pass"),
            Self::Fail => f.write_str("fail"),
            Self::Escalate => f.write_str("escalate"),
        }
    }
}
impl ::std::str::FromStr for GateEvaluatedPayloadResult {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "pass" => Ok(Self::Pass),
            "fail" => Ok(Self::Fail),
            "escalate" => Ok(Self::Escalate),
            _ => Err("invalid value".into()),
        }
    }
}
///`GateStepFinishedPayload`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
#[serde(deny_unknown_fields)]
pub struct GateStepFinishedPayload {
    pub attempt: PositiveInt,
    pub duration_ms: Count,
    pub result: GateStepFinishedPayloadResult,
    pub step: GateStepFinishedPayloadStep,
}
///`GateStepFinishedPayloadResult`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum GateStepFinishedPayloadResult {
    #[serde(rename = "pass")]
    Pass,
    #[serde(rename = "fail")]
    Fail,
    #[serde(rename = "not_run")]
    NotRun,
}
impl ::std::convert::TryFrom<&str> for GateStepFinishedPayloadResult {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for GateStepFinishedPayloadResult {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for GateStepFinishedPayloadResult {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Pass => f.write_str("pass"),
            Self::Fail => f.write_str("fail"),
            Self::NotRun => f.write_str("not_run"),
        }
    }
}
impl ::std::str::FromStr for GateStepFinishedPayloadResult {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "pass" => Ok(Self::Pass),
            "fail" => Ok(Self::Fail),
            "not_run" => Ok(Self::NotRun),
            _ => Err("invalid value".into()),
        }
    }
}
///`GateStepFinishedPayloadStep`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum GateStepFinishedPayloadStep {
    #[serde(rename = "scope")]
    Scope,
    #[serde(rename = "secrets")]
    Secrets,
    #[serde(rename = "dependencies")]
    Dependencies,
    #[serde(rename = "format")]
    Format,
    #[serde(rename = "lint")]
    Lint,
    #[serde(rename = "typecheck")]
    Typecheck,
    #[serde(rename = "repro_test")]
    ReproTest,
    #[serde(rename = "test")]
    Test,
    #[serde(rename = "coverage")]
    Coverage,
    #[serde(rename = "sonar")]
    Sonar,
    #[serde(rename = "integrity")]
    Integrity,
}
impl ::std::convert::TryFrom<&str> for GateStepFinishedPayloadStep {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for GateStepFinishedPayloadStep {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for GateStepFinishedPayloadStep {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Scope => f.write_str("scope"),
            Self::Secrets => f.write_str("secrets"),
            Self::Dependencies => f.write_str("dependencies"),
            Self::Format => f.write_str("format"),
            Self::Lint => f.write_str("lint"),
            Self::Typecheck => f.write_str("typecheck"),
            Self::ReproTest => f.write_str("repro_test"),
            Self::Test => f.write_str("test"),
            Self::Coverage => f.write_str("coverage"),
            Self::Sonar => f.write_str("sonar"),
            Self::Integrity => f.write_str("integrity"),
        }
    }
}
impl ::std::str::FromStr for GateStepFinishedPayloadStep {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "scope" => Ok(Self::Scope),
            "secrets" => Ok(Self::Secrets),
            "dependencies" => Ok(Self::Dependencies),
            "format" => Ok(Self::Format),
            "lint" => Ok(Self::Lint),
            "typecheck" => Ok(Self::Typecheck),
            "repro_test" => Ok(Self::ReproTest),
            "test" => Ok(Self::Test),
            "coverage" => Ok(Self::Coverage),
            "sonar" => Ok(Self::Sonar),
            "integrity" => Ok(Self::Integrity),
            _ => Err("invalid value".into()),
        }
    }
}
///`GitSha`
#[derive(::serde::Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct GitSha(::std::string::String);
impl ::std::ops::Deref for GitSha {
    type Target = ::std::string::String;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}
impl ::std::convert::From<GitSha> for ::std::string::String {
    fn from(value: GitSha) -> Self {
        value.0
    }
}
impl ::std::convert::TryFrom<&str> for GitSha {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        static PATTERN: ::std::sync::LazyLock<::regress::Regex> = ::std::sync::LazyLock::new(||
        { ::regress::Regex::with_flags("^[0-9a-f]{40}$", "u").unwrap() });
        if PATTERN.find(value).is_none() {
            return Err("doesn't match pattern \"^[0-9a-f]{40}$\"".into());
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<::std::string::String> for GitSha {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value.as_str())
    }
}
impl ::std::fmt::Display for GitSha {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        self.0.fmt(f)
    }
}
impl ::std::str::FromStr for GitSha {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value)
    }
}
impl<'de> ::serde::Deserialize<'de> for GitSha {
    fn deserialize<D>(deserializer: D) -> ::std::result::Result<Self, D::Error>
    where
        D: ::serde::Deserializer<'de>,
    {
        ::std::convert::TryFrom::try_from(
                ::std::string::String::deserialize(deserializer)?,
            )
            .map_err(|e: self::error::ConversionError| {
                <D::Error as ::serde::de::Error>::custom(e.to_string())
            })
    }
}
///The resolved autonomy for this run: action x risk tier x environment -> mode. Replaces autonomy_level of schema 5.
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
#[serde(deny_unknown_fields)]
pub struct Governance {
    ///One entry per action, sorted by action. Every action appears.
    pub action_modes: [ActionMode; 5usize],
    pub data_class: DataClass,
    pub environment: Environment,
    ///The policy version the modes were resolved from.
    pub policy_sha256: Sha256,
    pub risk_tier: RiskTier,
}
///`Hook`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum Hook {
    #[serde(rename = "pre_llm")]
    PreLlm,
    #[serde(rename = "during_llm")]
    DuringLlm,
    #[serde(rename = "post_llm")]
    PostLlm,
    #[serde(rename = "pre_tool")]
    PreTool,
    #[serde(rename = "post_tool")]
    PostTool,
}
impl ::std::convert::TryFrom<&str> for Hook {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for Hook {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for Hook {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::PreLlm => f.write_str("pre_llm"),
            Self::DuringLlm => f.write_str("during_llm"),
            Self::PostLlm => f.write_str("post_llm"),
            Self::PreTool => f.write_str("pre_tool"),
            Self::PostTool => f.write_str("post_tool"),
        }
    }
}
impl ::std::str::FromStr for Hook {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "pre_llm" => Ok(Self::PreLlm),
            "during_llm" => Ok(Self::DuringLlm),
            "post_llm" => Ok(Self::PostLlm),
            "pre_tool" => Ok(Self::PreTool),
            "post_tool" => Ok(Self::PostTool),
            _ => Err("invalid value".into()),
        }
    }
}
///`Host`
#[derive(::serde::Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct Host(::std::string::String);
impl ::std::ops::Deref for Host {
    type Target = ::std::string::String;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}
impl ::std::convert::From<Host> for ::std::string::String {
    fn from(value: Host) -> Self {
        value.0
    }
}
impl ::std::convert::TryFrom<&str> for Host {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        if value.chars().count() > 259usize {
            return Err("longer than 259 characters".into());
        }
        static PATTERN: ::std::sync::LazyLock<::regress::Regex> = ::std::sync::LazyLock::new(||
        {
            ::regress::Regex::with_flags(
                    "^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*(:[0-9]{1,5})?$",
                    "u",
                )
                .unwrap()
        });
        if PATTERN.find(value).is_none() {
            return Err(
                "doesn't match pattern \"^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*(:[0-9]{1,5})?$\""
                    .into(),
            );
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<::std::string::String> for Host {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value.as_str())
    }
}
impl ::std::fmt::Display for Host {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        self.0.fmt(f)
    }
}
impl ::std::str::FromStr for Host {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value)
    }
}
impl<'de> ::serde::Deserialize<'de> for Host {
    fn deserialize<D>(deserializer: D) -> ::std::result::Result<Self, D::Error>
    where
        D: ::serde::Deserializer<'de>,
    {
        ::std::convert::TryFrom::try_from(
                ::std::string::String::deserialize(deserializer)?,
            )
            .map_err(|e: self::error::ConversionError| {
                <D::Error as ::serde::de::Error>::custom(e.to_string())
            })
    }
}
///`ImageDigest`
#[derive(::serde::Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct ImageDigest(::std::string::String);
impl ::std::ops::Deref for ImageDigest {
    type Target = ::std::string::String;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}
impl ::std::convert::From<ImageDigest> for ::std::string::String {
    fn from(value: ImageDigest) -> Self {
        value.0
    }
}
impl ::std::convert::TryFrom<&str> for ImageDigest {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        static PATTERN: ::std::sync::LazyLock<::regress::Regex> = ::std::sync::LazyLock::new(||
        { ::regress::Regex::with_flags("^sha256:[0-9a-f]{64}$", "u").unwrap() });
        if PATTERN.find(value).is_none() {
            return Err("doesn't match pattern \"^sha256:[0-9a-f]{64}$\"".into());
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<::std::string::String> for ImageDigest {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value.as_str())
    }
}
impl ::std::fmt::Display for ImageDigest {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        self.0.fmt(f)
    }
}
impl ::std::str::FromStr for ImageDigest {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value)
    }
}
impl<'de> ::serde::Deserialize<'de> for ImageDigest {
    fn deserialize<D>(deserializer: D) -> ::std::result::Result<Self, D::Error>
    where
        D: ::serde::Deserializer<'de>,
    {
        ::std::convert::TryFrom::try_from(
                ::std::string::String::deserialize(deserializer)?,
            )
            .map_err(|e: self::error::ConversionError| {
                <D::Error as ::serde::de::Error>::custom(e.to_string())
            })
    }
}
///`Interceptor`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
#[serde(deny_unknown_fields)]
pub struct Interceptor {
    pub hook: Hook,
    pub interceptor_key: Key,
    pub interceptor_version: VersionLabel,
    ///fail_open is allowed only for an interceptor of trust tier first_party on a non-prod environment (README invariant I8).
    pub on_failure: InterceptorOnFailure,
    pub order: i64,
    pub sha256: Sha256,
    pub timeout_ms: i64,
}
///`InterceptorDecidedPayload`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
#[serde(deny_unknown_fields)]
pub struct InterceptorDecidedPayload {
    pub decision: InterceptorDecision,
    pub duration_ms: Count,
    pub hook: Hook,
    pub interceptor_key: Key,
    pub interceptor_version: VersionLabel,
    #[serde(
        default,
        deserialize_with = "::json_serde::deserialize_some",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub reason: ::std::option::Option<Code>,
}
///`InterceptorDecision`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum InterceptorDecision {
    #[serde(rename = "allow")]
    Allow,
    #[serde(rename = "modify")]
    Modify,
    #[serde(rename = "deny")]
    Deny,
    #[serde(rename = "escalate")]
    Escalate,
}
impl ::std::convert::TryFrom<&str> for InterceptorDecision {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for InterceptorDecision {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for InterceptorDecision {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Allow => f.write_str("allow"),
            Self::Modify => f.write_str("modify"),
            Self::Deny => f.write_str("deny"),
            Self::Escalate => f.write_str("escalate"),
        }
    }
}
impl ::std::str::FromStr for InterceptorDecision {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "allow" => Ok(Self::Allow),
            "modify" => Ok(Self::Modify),
            "deny" => Ok(Self::Deny),
            "escalate" => Ok(Self::Escalate),
            _ => Err("invalid value".into()),
        }
    }
}
///`InterceptorFailedPayload`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
#[serde(deny_unknown_fields)]
pub struct InterceptorFailedPayload {
    pub hook: Hook,
    pub interceptor_key: Key,
    pub on_failure: InterceptorFailedPayloadOnFailure,
    pub reason: InterceptorFailedPayloadReason,
}
///`InterceptorFailedPayloadOnFailure`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum InterceptorFailedPayloadOnFailure {
    #[serde(rename = "fail_closed")]
    FailClosed,
    #[serde(rename = "fail_open")]
    FailOpen,
}
impl ::std::convert::TryFrom<&str> for InterceptorFailedPayloadOnFailure {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String>
for InterceptorFailedPayloadOnFailure {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for InterceptorFailedPayloadOnFailure {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::FailClosed => f.write_str("fail_closed"),
            Self::FailOpen => f.write_str("fail_open"),
        }
    }
}
impl ::std::str::FromStr for InterceptorFailedPayloadOnFailure {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "fail_closed" => Ok(Self::FailClosed),
            "fail_open" => Ok(Self::FailOpen),
            _ => Err("invalid value".into()),
        }
    }
}
///`InterceptorFailedPayloadReason`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum InterceptorFailedPayloadReason {
    #[serde(rename = "timeout")]
    Timeout,
    #[serde(rename = "error")]
    Error,
    #[serde(rename = "unreachable")]
    Unreachable,
    #[serde(rename = "bad_response")]
    BadResponse,
}
impl ::std::convert::TryFrom<&str> for InterceptorFailedPayloadReason {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for InterceptorFailedPayloadReason {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for InterceptorFailedPayloadReason {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Timeout => f.write_str("timeout"),
            Self::Error => f.write_str("error"),
            Self::Unreachable => f.write_str("unreachable"),
            Self::BadResponse => f.write_str("bad_response"),
        }
    }
}
impl ::std::str::FromStr for InterceptorFailedPayloadReason {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "timeout" => Ok(Self::Timeout),
            "error" => Ok(Self::Error),
            "unreachable" => Ok(Self::Unreachable),
            "bad_response" => Ok(Self::BadResponse),
            _ => Err("invalid value".into()),
        }
    }
}
///fail_open is allowed only for an interceptor of trust tier first_party on a non-prod environment (README invariant I8).
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum InterceptorOnFailure {
    #[serde(rename = "fail_closed")]
    FailClosed,
    #[serde(rename = "fail_open")]
    FailOpen,
}
impl ::std::convert::TryFrom<&str> for InterceptorOnFailure {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for InterceptorOnFailure {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for InterceptorOnFailure {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::FailClosed => f.write_str("fail_closed"),
            Self::FailOpen => f.write_str("fail_open"),
        }
    }
}
impl ::std::str::FromStr for InterceptorOnFailure {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "fail_closed" => Ok(Self::FailClosed),
            "fail_open" => Ok(Self::FailOpen),
            _ => Err("invalid value".into()),
        }
    }
}
///A register key of an agent, skill, tool or interceptor: unique per tenant, never reused.
#[derive(::serde::Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct Key(::std::string::String);
impl ::std::ops::Deref for Key {
    type Target = ::std::string::String;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}
impl ::std::convert::From<Key> for ::std::string::String {
    fn from(value: Key) -> Self {
        value.0
    }
}
impl ::std::convert::TryFrom<&str> for Key {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        static PATTERN: ::std::sync::LazyLock<::regress::Regex> = ::std::sync::LazyLock::new(||
        { ::regress::Regex::with_flags("^[a-z][a-z0-9-]{1,62}$", "u").unwrap() });
        if PATTERN.find(value).is_none() {
            return Err("doesn't match pattern \"^[a-z][a-z0-9-]{1,62}$\"".into());
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<::std::string::String> for Key {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value.as_str())
    }
}
impl ::std::fmt::Display for Key {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        self.0.fmt(f)
    }
}
impl ::std::str::FromStr for Key {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value)
    }
}
impl<'de> ::serde::Deserialize<'de> for Key {
    fn deserialize<D>(deserializer: D) -> ::std::result::Result<Self, D::Error>
    where
        D: ::serde::Deserializer<'de>,
    {
        ::std::convert::TryFrom::try_from(
                ::std::string::String::deserialize(deserializer)?,
            )
            .map_err(|e: self::error::ConversionError| {
                <D::Error as ::serde::de::Error>::custom(e.to_string())
            })
    }
}
///Collections the search_knowledge tool may read in this run.
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
#[serde(deny_unknown_fields)]
pub struct Knowledge {
    ///Sorted by collection_id.
    pub collections: ::std::vec::Vec<KnowledgeCollectionsItem>,
    pub max_results: ::std::num::NonZeroU64,
}
///`KnowledgeCollectionsItem`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
#[serde(deny_unknown_fields)]
pub struct KnowledgeCollectionsItem {
    pub collection_id: Uuid,
    pub embedding_model: Model,
    pub index_version: PositiveInt,
}
///`KnowledgeSearchedPayload`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
#[serde(deny_unknown_fields)]
pub struct KnowledgeSearchedPayload {
    pub collection_id: Uuid,
    pub duration_ms: Count,
    pub results: Count,
}
///`LoopDetectedPayload`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
#[serde(deny_unknown_fields)]
pub struct LoopDetectedPayload {
    pub identical_calls: Count,
    pub idle_minutes: Count,
    pub threshold: PositiveInt,
}
///`Memory`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
#[serde(deny_unknown_fields)]
pub struct Memory {
    pub reason: MemoryReason,
    #[serde(deserialize_with = "::std::option::Option::deserialize")]
    pub set_sha256: ::std::option::Option<Sha256>,
    #[serde(deserialize_with = "::std::option::Option::deserialize")]
    pub version: ::std::option::Option<PositiveInt>,
}
///`MemoryReason`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum MemoryReason {
    #[serde(rename = "approved")]
    Approved,
    #[serde(rename = "none")]
    None,
    #[serde(rename = "unapproved")]
    Unapproved,
    #[serde(rename = "revoked")]
    Revoked,
    #[serde(rename = "tree_truncated")]
    TreeTruncated,
    #[serde(rename = "disabled")]
    Disabled,
}
impl ::std::convert::TryFrom<&str> for MemoryReason {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for MemoryReason {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for MemoryReason {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Approved => f.write_str("approved"),
            Self::None => f.write_str("none"),
            Self::Unapproved => f.write_str("unapproved"),
            Self::Revoked => f.write_str("revoked"),
            Self::TreeTruncated => f.write_str("tree_truncated"),
            Self::Disabled => f.write_str("disabled"),
        }
    }
}
impl ::std::str::FromStr for MemoryReason {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "approved" => Ok(Self::Approved),
            "none" => Ok(Self::None),
            "unapproved" => Ok(Self::Unapproved),
            "revoked" => Ok(Self::Revoked),
            "tree_truncated" => Ok(Self::TreeTruncated),
            "disabled" => Ok(Self::Disabled),
            _ => Err("invalid value".into()),
        }
    }
}
///A model gateway name. No space, no '@', no '+' (the run_events CHECK refuses them).
#[derive(::serde::Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct Model(::std::string::String);
impl ::std::ops::Deref for Model {
    type Target = ::std::string::String;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}
impl ::std::convert::From<Model> for ::std::string::String {
    fn from(value: Model) -> Self {
        value.0
    }
}
impl ::std::convert::TryFrom<&str> for Model {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        static PATTERN: ::std::sync::LazyLock<::regress::Regex> = ::std::sync::LazyLock::new(||
        {
            ::regress::Regex::with_flags("^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$", "u")
                .unwrap()
        });
        if PATTERN.find(value).is_none() {
            return Err(
                "doesn't match pattern \"^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$\"".into(),
            );
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<::std::string::String> for Model {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value.as_str())
    }
}
impl ::std::fmt::Display for Model {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        self.0.fmt(f)
    }
}
impl ::std::str::FromStr for Model {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value)
    }
}
impl<'de> ::serde::Deserialize<'de> for Model {
    fn deserialize<D>(deserializer: D) -> ::std::result::Result<Self, D::Error>
    where
        D: ::serde::Deserializer<'de>,
    {
        ::std::convert::TryFrom::try_from(
                ::std::string::String::deserialize(deserializer)?,
            )
            .map_err(|e: self::error::ConversionError| {
                <D::Error as ::serde::de::Error>::custom(e.to_string())
            })
    }
}
///`ModelCalledPayload`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
#[serde(deny_unknown_fields)]
pub struct ModelCalledPayload {
    pub cached_input_tokens: Count,
    pub cost_usd: Usd,
    pub duration_ms: Count,
    pub input_tokens: Count,
    pub model: Model,
    pub output_tokens: Count,
}
///Where model calls may go (aegis-provider ModelPolicy). allowed_prefixes e.g. ['jp.'] keeps processing in Japan.
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
#[serde(deny_unknown_fields)]
pub struct ModelPolicy {
    pub kind: ModelPolicyKind,
    pub prefixes: ::std::vec::Vec<ModelPolicyPrefixesItem>,
}
///`ModelPolicyKind`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum ModelPolicyKind {
    #[serde(rename = "any")]
    Any,
    #[serde(rename = "allowed_prefixes")]
    AllowedPrefixes,
    #[serde(rename = "local_only")]
    LocalOnly,
}
impl ::std::convert::TryFrom<&str> for ModelPolicyKind {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for ModelPolicyKind {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for ModelPolicyKind {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Any => f.write_str("any"),
            Self::AllowedPrefixes => f.write_str("allowed_prefixes"),
            Self::LocalOnly => f.write_str("local_only"),
        }
    }
}
impl ::std::str::FromStr for ModelPolicyKind {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "any" => Ok(Self::Any),
            "allowed_prefixes" => Ok(Self::AllowedPrefixes),
            "local_only" => Ok(Self::LocalOnly),
            _ => Err("invalid value".into()),
        }
    }
}
///`ModelPolicyPrefixesItem`
#[derive(::serde::Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct ModelPolicyPrefixesItem(::std::string::String);
impl ::std::ops::Deref for ModelPolicyPrefixesItem {
    type Target = ::std::string::String;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}
impl ::std::convert::From<ModelPolicyPrefixesItem> for ::std::string::String {
    fn from(value: ModelPolicyPrefixesItem) -> Self {
        value.0
    }
}
impl ::std::convert::TryFrom<&str> for ModelPolicyPrefixesItem {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        static PATTERN: ::std::sync::LazyLock<::regress::Regex> = ::std::sync::LazyLock::new(||
        { ::regress::Regex::with_flags("^[a-z0-9][a-z0-9.-]{0,31}$", "u").unwrap() });
        if PATTERN.find(value).is_none() {
            return Err("doesn't match pattern \"^[a-z0-9][a-z0-9.-]{0,31}$\"".into());
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<::std::string::String> for ModelPolicyPrefixesItem {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value.as_str())
    }
}
impl ::std::fmt::Display for ModelPolicyPrefixesItem {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        self.0.fmt(f)
    }
}
impl ::std::str::FromStr for ModelPolicyPrefixesItem {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value)
    }
}
impl<'de> ::serde::Deserialize<'de> for ModelPolicyPrefixesItem {
    fn deserialize<D>(deserializer: D) -> ::std::result::Result<Self, D::Error>
    where
        D: ::serde::Deserializer<'de>,
    {
        ::std::convert::TryFrom::try_from(
                ::std::string::String::deserialize(deserializer)?,
            )
            .map_err(|e: self::error::ConversionError| {
                <D::Error as ::serde::de::Error>::custom(e.to_string())
            })
    }
}
///POST /v1/poll.
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
#[serde(deny_unknown_fields)]
pub struct PollRequest {
    pub api_version: PollRequestApiVersion,
    ///The seq of the last engine event the runner has stored, 0 for none. It confirms every event up to this one.
    pub last_seq: Count,
}
///`PollRequestApiVersion`
#[derive(::serde::Serialize, Clone, Copy, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct PollRequestApiVersion(i64);
impl ::std::ops::Deref for PollRequestApiVersion {
    type Target = i64;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}
impl ::std::convert::From<PollRequestApiVersion> for i64 {
    fn from(value: PollRequestApiVersion) -> Self {
        value.0
    }
}
impl ::std::convert::TryFrom<i64> for PollRequestApiVersion {
    type Error = self::error::ConversionError;
    fn try_from(
        value: i64,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        if ![1_i64].contains(&value) {
            Err("invalid value".into())
        } else {
            Ok(Self(value))
        }
    }
}
impl ::std::fmt::Display for PollRequestApiVersion {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        self.0.fmt(f)
    }
}
impl ::std::str::FromStr for PollRequestApiVersion {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value
            .parse::<i64>()
            .map_err(|e| ::std::string::ToString::to_string(&e).into())
            .and_then(Self::try_from)
    }
}
impl<'de> ::serde::Deserialize<'de> for PollRequestApiVersion {
    fn deserialize<D>(deserializer: D) -> ::std::result::Result<Self, D::Error>
    where
        D: ::serde::Deserializer<'de>,
    {
        Self::try_from(<i64>::deserialize(deserializer)?)
            .map_err(|e| { <D::Error as ::serde::de::Error>::custom(e.to_string()) })
    }
}
///The answer to a poll.
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
#[serde(deny_unknown_fields)]
pub struct PollResponse {
    pub api_version: PollResponseApiVersion,
    ///The events after last_seq, in order and without a gap.
    pub events: ::std::vec::Vec<RunEvent>,
    pub progress: Progress,
    ///stopping: the engine is ending its work. finished: the result is ready, and no event follows those already written.
    pub state: PollResponseState,
    ///The step the engine waits for. The same one comes with every poll until its result is there.
    #[serde(deserialize_with = "::std::option::Option::deserialize")]
    pub step: ::std::option::Option<StepRequest>,
}
///`PollResponseApiVersion`
#[derive(::serde::Serialize, Clone, Copy, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct PollResponseApiVersion(i64);
impl ::std::ops::Deref for PollResponseApiVersion {
    type Target = i64;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}
impl ::std::convert::From<PollResponseApiVersion> for i64 {
    fn from(value: PollResponseApiVersion) -> Self {
        value.0
    }
}
impl ::std::convert::TryFrom<i64> for PollResponseApiVersion {
    type Error = self::error::ConversionError;
    fn try_from(
        value: i64,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        if ![1_i64].contains(&value) {
            Err("invalid value".into())
        } else {
            Ok(Self(value))
        }
    }
}
impl ::std::fmt::Display for PollResponseApiVersion {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        self.0.fmt(f)
    }
}
impl ::std::str::FromStr for PollResponseApiVersion {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value
            .parse::<i64>()
            .map_err(|e| ::std::string::ToString::to_string(&e).into())
            .and_then(Self::try_from)
    }
}
impl<'de> ::serde::Deserialize<'de> for PollResponseApiVersion {
    fn deserialize<D>(deserializer: D) -> ::std::result::Result<Self, D::Error>
    where
        D: ::serde::Deserializer<'de>,
    {
        Self::try_from(<i64>::deserialize(deserializer)?)
            .map_err(|e| { <D::Error as ::serde::de::Error>::custom(e.to_string()) })
    }
}
///stopping: the engine is ending its work. finished: the result is ready, and no event follows those already written.
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum PollResponseState {
    #[serde(rename = "running")]
    Running,
    #[serde(rename = "stopping")]
    Stopping,
    #[serde(rename = "finished")]
    Finished,
}
impl ::std::convert::TryFrom<&str> for PollResponseState {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for PollResponseState {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for PollResponseState {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Running => f.write_str("running"),
            Self::Stopping => f.write_str("stopping"),
            Self::Finished => f.write_str("finished"),
        }
    }
}
impl ::std::str::FromStr for PollResponseState {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "running" => Ok(Self::Running),
            "stopping" => Ok(Self::Stopping),
            "finished" => Ok(Self::Finished),
            _ => Err("invalid value".into()),
        }
    }
}
///`PositiveInt`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
#[serde(transparent)]
pub struct PositiveInt(pub ::std::num::NonZeroU64);
impl ::std::ops::Deref for PositiveInt {
    type Target = ::std::num::NonZeroU64;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}
impl ::std::convert::From<PositiveInt> for ::std::num::NonZeroU64 {
    fn from(value: PositiveInt) -> Self {
        value.0
    }
}
impl ::std::convert::From<::std::num::NonZeroU64> for PositiveInt {
    fn from(value: ::std::num::NonZeroU64) -> Self {
        Self(value)
    }
}
impl ::std::fmt::Display for PositiveInt {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        self.0.fmt(f)
    }
}
impl ::std::str::FromStr for PositiveInt {
    type Err = <::std::num::NonZeroU64 as ::std::str::FromStr>::Err;
    fn from_str(value: &str) -> ::std::result::Result<Self, Self::Err> {
        Ok(Self(value.parse()?))
    }
}
///A USD decimal string greater than zero.
#[derive(::serde::Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct PositiveUsd(::std::string::String);
impl ::std::ops::Deref for PositiveUsd {
    type Target = ::std::string::String;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}
impl ::std::convert::From<PositiveUsd> for ::std::string::String {
    fn from(value: PositiveUsd) -> Self {
        value.0
    }
}
impl ::std::convert::TryFrom<&str> for PositiveUsd {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        static PATTERN: ::std::sync::LazyLock<::regress::Regex> = ::std::sync::LazyLock::new(||
        {
            ::regress::Regex::with_flags(
                    "^(?!0(\\.0{1,6})?$)(0|[1-9][0-9]{0,11})(\\.[0-9]{1,6})?$",
                    "u",
                )
                .unwrap()
        });
        if PATTERN.find(value).is_none() {
            return Err(
                "doesn't match pattern \"^(?!0(\\.0{1,6})?$)(0|[1-9][0-9]{0,11})(\\.[0-9]{1,6})?$\""
                    .into(),
            );
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<::std::string::String> for PositiveUsd {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value.as_str())
    }
}
impl ::std::fmt::Display for PositiveUsd {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        self.0.fmt(f)
    }
}
impl ::std::str::FromStr for PositiveUsd {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value)
    }
}
impl<'de> ::serde::Deserialize<'de> for PositiveUsd {
    fn deserialize<D>(deserializer: D) -> ::std::result::Result<Self, D::Error>
    where
        D: ::serde::Deserializer<'de>,
    {
        ::std::convert::TryFrom::try_from(
                ::std::string::String::deserialize(deserializer)?,
            )
            .map_err(|e: self::error::ConversionError| {
                <D::Error as ::serde::de::Error>::custom(e.to_string())
            })
    }
}
///Totals of finished work. When none of them grows, the run is stalled (ADR-C05 D7).
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
#[serde(deny_unknown_fields)]
pub struct Progress {
    pub gate_steps: Count,
    pub model_calls: Count,
    pub tool_calls: Count,
}
///One Ed25519 public key.
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
#[serde(deny_unknown_fields)]
pub struct PublicKey {
    ///Base64 of the 32 bytes.
    pub key: PublicKeyKey,
    pub version: ::std::num::NonZeroU64,
}
///Base64 of the 32 bytes.
#[derive(::serde::Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct PublicKeyKey(::std::string::String);
impl ::std::ops::Deref for PublicKeyKey {
    type Target = ::std::string::String;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}
impl ::std::convert::From<PublicKeyKey> for ::std::string::String {
    fn from(value: PublicKeyKey) -> Self {
        value.0
    }
}
impl ::std::convert::TryFrom<&str> for PublicKeyKey {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        static PATTERN: ::std::sync::LazyLock<::regress::Regex> = ::std::sync::LazyLock::new(||
        {
            ::regress::Regex::with_flags("^[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=$", "u")
                .unwrap()
        });
        if PATTERN.find(value).is_none() {
            return Err(
                "doesn't match pattern \"^[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=$\"".into(),
            );
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<::std::string::String> for PublicKeyKey {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value.as_str())
    }
}
impl ::std::fmt::Display for PublicKeyKey {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        self.0.fmt(f)
    }
}
impl ::std::str::FromStr for PublicKeyKey {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value)
    }
}
impl<'de> ::serde::Deserialize<'de> for PublicKeyKey {
    fn deserialize<D>(deserializer: D) -> ::std::result::Result<Self, D::Error>
    where
        D: ::serde::Deserializer<'de>,
    {
        ::std::convert::TryFrom::try_from(
                ::std::string::String::deserialize(deserializer)?,
            )
            .map_err(|e: self::error::ConversionError| {
                <D::Error as ::serde::de::Error>::custom(e.to_string())
            })
    }
}
///`Repo`
#[derive(::serde::Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct Repo(::std::string::String);
impl ::std::ops::Deref for Repo {
    type Target = ::std::string::String;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}
impl ::std::convert::From<Repo> for ::std::string::String {
    fn from(value: Repo) -> Self {
        value.0
    }
}
impl ::std::convert::TryFrom<&str> for Repo {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        static PATTERN: ::std::sync::LazyLock<::regress::Regex> = ::std::sync::LazyLock::new(||
        {
            ::regress::Regex::with_flags(
                    "^[A-Za-z0-9_.-]{1,100}/[A-Za-z0-9_.-]{1,100}$",
                    "u",
                )
                .unwrap()
        });
        if PATTERN.find(value).is_none() {
            return Err(
                "doesn't match pattern \"^[A-Za-z0-9_.-]{1,100}/[A-Za-z0-9_.-]{1,100}$\""
                    .into(),
            );
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<::std::string::String> for Repo {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value.as_str())
    }
}
impl ::std::fmt::Display for Repo {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        self.0.fmt(f)
    }
}
impl ::std::str::FromStr for Repo {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value)
    }
}
impl<'de> ::serde::Deserialize<'de> for Repo {
    fn deserialize<D>(deserializer: D) -> ::std::result::Result<Self, D::Error>
    where
        D: ::serde::Deserializer<'de>,
    {
        ::std::convert::TryFrom::try_from(
                ::std::string::String::deserialize(deserializer)?,
            )
            .map_err(|e: self::error::ConversionError| {
                <D::Error as ::serde::de::Error>::custom(e.to_string())
            })
    }
}
///A folder of the repository, relative, no '..', no leading or trailing '/'. '' is the whole repository.
#[derive(::serde::Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct RepoPath(::std::string::String);
impl ::std::ops::Deref for RepoPath {
    type Target = ::std::string::String;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}
impl ::std::convert::From<RepoPath> for ::std::string::String {
    fn from(value: RepoPath) -> Self {
        value.0
    }
}
impl ::std::convert::TryFrom<&str> for RepoPath {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        if value.chars().count() > 512usize {
            return Err("longer than 512 characters".into());
        }
        static PATTERN: ::std::sync::LazyLock<::regress::Regex> = ::std::sync::LazyLock::new(||
        {
            ::regress::Regex::with_flags(
                    "^$|^(?!.*(^|/)\\.\\.?(/|$))[A-Za-z0-9_.@+-]+(/[A-Za-z0-9_.@+-]+)*$",
                    "u",
                )
                .unwrap()
        });
        if PATTERN.find(value).is_none() {
            return Err(
                "doesn't match pattern \"^$|^(?!.*(^|/)\\.\\.?(/|$))[A-Za-z0-9_.@+-]+(/[A-Za-z0-9_.@+-]+)*$\""
                    .into(),
            );
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<::std::string::String> for RepoPath {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value.as_str())
    }
}
impl ::std::fmt::Display for RepoPath {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        self.0.fmt(f)
    }
}
impl ::std::str::FromStr for RepoPath {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value)
    }
}
impl<'de> ::serde::Deserialize<'de> for RepoPath {
    fn deserialize<D>(deserializer: D) -> ::std::result::Result<Self, D::Error>
    where
        D: ::serde::Deserializer<'de>,
    {
        ::std::convert::TryFrom::try_from(
                ::std::string::String::deserialize(deserializer)?,
            )
            .map_err(|e: self::error::ConversionError| {
                <D::Error as ::serde::de::Error>::custom(e.to_string())
            })
    }
}
///`RiskTier`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum RiskTier {
    #[serde(rename = "low")]
    Low,
    #[serde(rename = "medium")]
    Medium,
    #[serde(rename = "high")]
    High,
    #[serde(rename = "critical")]
    Critical,
}
impl ::std::convert::TryFrom<&str> for RiskTier {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for RiskTier {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for RiskTier {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Low => f.write_str("low"),
            Self::Medium => f.write_str("medium"),
            Self::High => f.write_str("high"),
            Self::Critical => f.write_str("critical"),
        }
    }
}
impl ::std::str::FromStr for RiskTier {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "low" => Ok(Self::Low),
            "medium" => Ok(Self::Medium),
            "high" => Ok(Self::High),
            "critical" => Ok(Self::Critical),
            _ => Err("invalid value".into()),
        }
    }
}
///The signed permission for one agent run (Control plane -> Engine). Schema 6 follows schema 5 of governed-adlc-fw. The signed bytes are the RFC 8785 canonical JSON of the contract. This schema checks the shape; the invariants in README section 4 are checked in code on both sides.
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
#[serde(deny_unknown_fields)]
pub struct RunContract {
    pub agent: Agent,
    ///Model names allowed for this run's data class. Sorted, unique, at least one.
    pub allowed_models: ::std::vec::Vec<Model>,
    ///Built-in tool codes and register tools as 'tool:<key>'. Sorted, unique; may be empty.
    pub allowed_tools: ::std::vec::Vec<RunContractAllowedToolsItem>,
    pub base_sha: GitSha,
    ///The only branch the agent may push.
    pub branch: RunContractBranch,
    ///Carried on every Run Event, trace and log line of this run.
    pub correlation_id: Uuid,
    pub egress_allowlist: ::std::vec::Vec<Host>,
    pub expires_at: Timestamp,
    pub governance: Governance,
    pub intent_id: Uuid,
    ///The interceptor chain the gateways must apply, sorted by hook then order. May be empty only for an L0 dry run; the built-in interceptors always appear.
    pub interceptors: ::std::vec::Vec<Interceptor>,
    pub issued_at: Timestamp,
    #[serde(deserialize_with = "::std::option::Option::deserialize")]
    pub knowledge: ::std::option::Option<Knowledge>,
    pub loop_threshold: PositiveInt,
    pub max_budget_usd: PositiveUsd,
    pub max_duration_min: PositiveInt,
    pub max_iterations: PositiveInt,
    pub memory: Memory,
    pub model_policy: ModelPolicy,
    pub plan_id: Uuid,
    pub plan_sha256: Sha256,
    ///Files or path patterns from the plan approved at G3; G5 compares the real changes with them.
    pub planned_files: ::std::vec::Vec<RunContractPlannedFilesItem>,
    pub project_id: Uuid,
    pub repo: Repo,
    pub repo_path: RepoPath,
    pub run_id: Uuid,
    pub schema_version: RunContractSchemaVersion,
    pub tenant_id: Uuid,
    ///One grant per register tool in allowed_tools, sorted by tool_key.
    pub tool_grants: ::std::vec::Vec<ToolGrant>,
}
///`RunContractAllowedToolsItem`
#[derive(::serde::Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct RunContractAllowedToolsItem(::std::string::String);
impl ::std::ops::Deref for RunContractAllowedToolsItem {
    type Target = ::std::string::String;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}
impl ::std::convert::From<RunContractAllowedToolsItem> for ::std::string::String {
    fn from(value: RunContractAllowedToolsItem) -> Self {
        value.0
    }
}
impl ::std::convert::TryFrom<&str> for RunContractAllowedToolsItem {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        static PATTERN: ::std::sync::LazyLock<::regress::Regex> = ::std::sync::LazyLock::new(||
        {
            ::regress::Regex::with_flags("^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$", "u")
                .unwrap()
        });
        if PATTERN.find(value).is_none() {
            return Err(
                "doesn't match pattern \"^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$\"".into(),
            );
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<::std::string::String> for RunContractAllowedToolsItem {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value.as_str())
    }
}
impl ::std::fmt::Display for RunContractAllowedToolsItem {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        self.0.fmt(f)
    }
}
impl ::std::str::FromStr for RunContractAllowedToolsItem {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value)
    }
}
impl<'de> ::serde::Deserialize<'de> for RunContractAllowedToolsItem {
    fn deserialize<D>(deserializer: D) -> ::std::result::Result<Self, D::Error>
    where
        D: ::serde::Deserializer<'de>,
    {
        ::std::convert::TryFrom::try_from(
                ::std::string::String::deserialize(deserializer)?,
            )
            .map_err(|e: self::error::ConversionError| {
                <D::Error as ::serde::de::Error>::custom(e.to_string())
            })
    }
}
///The only branch the agent may push.
#[derive(::serde::Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct RunContractBranch(::std::string::String);
impl ::std::ops::Deref for RunContractBranch {
    type Target = ::std::string::String;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}
impl ::std::convert::From<RunContractBranch> for ::std::string::String {
    fn from(value: RunContractBranch) -> Self {
        value.0
    }
}
impl ::std::convert::TryFrom<&str> for RunContractBranch {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        static PATTERN: ::std::sync::LazyLock<::regress::Regex> = ::std::sync::LazyLock::new(||
        {
            ::regress::Regex::with_flags("^agent/INT-[0-9]{4}-[0-9]{4,9}$", "u").unwrap()
        });
        if PATTERN.find(value).is_none() {
            return Err(
                "doesn't match pattern \"^agent/INT-[0-9]{4}-[0-9]{4,9}$\"".into(),
            );
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<::std::string::String> for RunContractBranch {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value.as_str())
    }
}
impl ::std::fmt::Display for RunContractBranch {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        self.0.fmt(f)
    }
}
impl ::std::str::FromStr for RunContractBranch {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value)
    }
}
impl<'de> ::serde::Deserialize<'de> for RunContractBranch {
    fn deserialize<D>(deserializer: D) -> ::std::result::Result<Self, D::Error>
    where
        D: ::serde::Deserializer<'de>,
    {
        ::std::convert::TryFrom::try_from(
                ::std::string::String::deserialize(deserializer)?,
            )
            .map_err(|e: self::error::ConversionError| {
                <D::Error as ::serde::de::Error>::custom(e.to_string())
            })
    }
}
///`RunContractPlannedFilesItem`
#[derive(::serde::Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct RunContractPlannedFilesItem(::std::string::String);
impl ::std::ops::Deref for RunContractPlannedFilesItem {
    type Target = ::std::string::String;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}
impl ::std::convert::From<RunContractPlannedFilesItem> for ::std::string::String {
    fn from(value: RunContractPlannedFilesItem) -> Self {
        value.0
    }
}
impl ::std::convert::TryFrom<&str> for RunContractPlannedFilesItem {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        if value.chars().count() < 1usize {
            return Err("shorter than 1 characters".into());
        }
        if value.chars().count() > 1024usize {
            return Err("longer than 1024 characters".into());
        }
        static PATTERN: ::std::sync::LazyLock<::regress::Regex> = ::std::sync::LazyLock::new(||
        { ::regress::Regex::with_flags("^[^\\u0000]*$", "u").unwrap() });
        if PATTERN.find(value).is_none() {
            return Err("doesn't match pattern \"^[^\\u0000]*$\"".into());
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<::std::string::String> for RunContractPlannedFilesItem {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value.as_str())
    }
}
impl ::std::fmt::Display for RunContractPlannedFilesItem {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        self.0.fmt(f)
    }
}
impl ::std::str::FromStr for RunContractPlannedFilesItem {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value)
    }
}
impl<'de> ::serde::Deserialize<'de> for RunContractPlannedFilesItem {
    fn deserialize<D>(deserializer: D) -> ::std::result::Result<Self, D::Error>
    where
        D: ::serde::Deserializer<'de>,
    {
        ::std::convert::TryFrom::try_from(
                ::std::string::String::deserialize(deserializer)?,
            )
            .map_err(|e: self::error::ConversionError| {
                <D::Error as ::serde::de::Error>::custom(e.to_string())
            })
    }
}
///`RunContractSchemaVersion`
#[derive(::serde::Serialize, Clone, Copy, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct RunContractSchemaVersion(i64);
impl ::std::ops::Deref for RunContractSchemaVersion {
    type Target = i64;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}
impl ::std::convert::From<RunContractSchemaVersion> for i64 {
    fn from(value: RunContractSchemaVersion) -> Self {
        value.0
    }
}
impl ::std::convert::TryFrom<i64> for RunContractSchemaVersion {
    type Error = self::error::ConversionError;
    fn try_from(
        value: i64,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        if ![6_i64].contains(&value) {
            Err("invalid value".into())
        } else {
            Ok(Self(value))
        }
    }
}
impl ::std::fmt::Display for RunContractSchemaVersion {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        self.0.fmt(f)
    }
}
impl ::std::str::FromStr for RunContractSchemaVersion {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value
            .parse::<i64>()
            .map_err(|e| ::std::string::ToString::to_string(&e).into())
            .and_then(Self::try_from)
    }
}
impl<'de> ::serde::Deserialize<'de> for RunContractSchemaVersion {
    fn deserialize<D>(deserializer: D) -> ::std::result::Result<Self, D::Error>
    where
        D: ::serde::Deserializer<'de>,
    {
        Self::try_from(<i64>::deserialize(deserializer)?)
            .map_err(|e| { <D::Error as ::serde::de::Error>::custom(e.to_string()) })
    }
}
///`RunEndedPayload`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
#[serde(deny_unknown_fields)]
pub struct RunEndedPayload {
    pub status: RunEndedPayloadStatus,
    #[serde(
        default,
        deserialize_with = "::json_serde::deserialize_some",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub stop_reason: ::std::option::Option<Code>,
}
///`RunEndedPayloadStatus`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum RunEndedPayloadStatus {
    #[serde(rename = "succeeded")]
    Succeeded,
    #[serde(rename = "failed")]
    Failed,
    #[serde(rename = "stopped")]
    Stopped,
    #[serde(rename = "refused")]
    Refused,
}
impl ::std::convert::TryFrom<&str> for RunEndedPayloadStatus {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for RunEndedPayloadStatus {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for RunEndedPayloadStatus {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Succeeded => f.write_str("succeeded"),
            Self::Failed => f.write_str("failed"),
            Self::Stopped => f.write_str("stopped"),
            Self::Refused => f.write_str("refused"),
        }
    }
}
impl ::std::str::FromStr for RunEndedPayloadStatus {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "succeeded" => Ok(Self::Succeeded),
            "failed" => Ok(Self::Failed),
            "stopped" => Ok(Self::Stopped),
            "refused" => Ok(Self::Refused),
            _ => Err("invalid value".into()),
        }
    }
}
///One event of a run (Engine/gateways -> Control plane). Run events are append-only evidence, so a payload holds only IDs, codes, hashes, versions, counts and USD decimals: never free text, personal data or client data (paths, code, prompts, logs).
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
#[serde(tag = "type", deny_unknown_fields)]
pub enum RunEvent {
    /**ContractAccepted

The engine verified signature, schema, fingerprint and expiry.*/
    #[serde(rename = "contract_accepted")]
    ContractAccepted {
        correlation_id: Uuid,
        event_id: Uuid,
        event_schema: RunEventEventSchema,
        occurred_at: Timestamp,
        payload: ContractAcceptedPayload,
        run_id: Uuid,
        ///Per run and per source, from 1, no gap. (run_id, source, seq) is unique; a resend with the same event_id is a no-op.
        seq: PositiveInt,
        source: EventSource,
        tenant_id: Uuid,
    },
    /**ContractRejected

The engine refused the contract before any sandbox.*/
    #[serde(rename = "contract_rejected")]
    ContractRejected {
        correlation_id: Uuid,
        event_id: Uuid,
        event_schema: RunEventEventSchema,
        occurred_at: Timestamp,
        payload: ContractRejectedPayload,
        run_id: Uuid,
        ///Per run and per source, from 1, no gap. (run_id, source, seq) is unique; a resend with the same event_id is a no-op.
        seq: PositiveInt,
        source: EventSource,
        tenant_id: Uuid,
    },
    /**EngineStarted

The engine began driving the agent.*/
    #[serde(rename = "engine_started")]
    EngineStarted {
        correlation_id: Uuid,
        event_id: Uuid,
        event_schema: RunEventEventSchema,
        occurred_at: Timestamp,
        payload: EngineStartedPayload,
        run_id: Uuid,
        ///Per run and per source, from 1, no gap. (run_id, source, seq) is unique; a resend with the same event_id is a no-op.
        seq: PositiveInt,
        source: EventSource,
        tenant_id: Uuid,
    },
    /**SkillLoaded

A skill of the fingerprint was loaded, hash checked.*/
    #[serde(rename = "skill_loaded")]
    SkillLoaded {
        correlation_id: Uuid,
        event_id: Uuid,
        event_schema: RunEventEventSchema,
        occurred_at: Timestamp,
        payload: SkillLoadedPayload,
        run_id: Uuid,
        ///Per run and per source, from 1, no gap. (run_id, source, seq) is unique; a resend with the same event_id is a no-op.
        seq: PositiveInt,
        source: EventSource,
        tenant_id: Uuid,
    },
    /**ModelCalled

One model call through the Model Gateway. Codes and counts only, never a prompt.*/
    #[serde(rename = "model_called")]
    ModelCalled {
        correlation_id: Uuid,
        event_id: Uuid,
        event_schema: RunEventEventSchema,
        occurred_at: Timestamp,
        payload: ModelCalledPayload,
        run_id: Uuid,
        ///Per run and per source, from 1, no gap. (run_id, source, seq) is unique; a resend with the same event_id is a no-op.
        seq: PositiveInt,
        source: EventSource,
        tenant_id: Uuid,
    },
    /**InterceptorDecided

An interceptor returned a decision other than allow, or allow on a sampled call.*/
    #[serde(rename = "interceptor_decided")]
    InterceptorDecided {
        correlation_id: Uuid,
        event_id: Uuid,
        event_schema: RunEventEventSchema,
        occurred_at: Timestamp,
        payload: InterceptorDecidedPayload,
        run_id: Uuid,
        ///Per run and per source, from 1, no gap. (run_id, source, seq) is unique; a resend with the same event_id is a no-op.
        seq: PositiveInt,
        source: EventSource,
        tenant_id: Uuid,
    },
    /**InterceptorFailed

An interceptor errored or timed out; on_failure says what the gateway did.*/
    #[serde(rename = "interceptor_failed")]
    InterceptorFailed {
        correlation_id: Uuid,
        event_id: Uuid,
        event_schema: RunEventEventSchema,
        occurred_at: Timestamp,
        payload: InterceptorFailedPayload,
        run_id: Uuid,
        ///Per run and per source, from 1, no gap. (run_id, source, seq) is unique; a resend with the same event_id is a no-op.
        seq: PositiveInt,
        source: EventSource,
        tenant_id: Uuid,
    },
    /**ToolUsed

Once per register tool at run end, counted by the Tool Gateway.*/
    #[serde(rename = "tool_used")]
    ToolUsed {
        correlation_id: Uuid,
        event_id: Uuid,
        event_schema: RunEventEventSchema,
        occurred_at: Timestamp,
        payload: ToolUsedPayload,
        run_id: Uuid,
        ///Per run and per source, from 1, no gap. (run_id, source, seq) is unique; a resend with the same event_id is a no-op.
        seq: PositiveInt,
        source: EventSource,
        tenant_id: Uuid,
    },
    /**ToolRefused

The first call the Tool Gateway refused for a reason, once per reason.*/
    #[serde(rename = "tool_refused")]
    ToolRefused {
        correlation_id: Uuid,
        event_id: Uuid,
        event_schema: RunEventEventSchema,
        occurred_at: Timestamp,
        payload: ToolRefusedPayload,
        run_id: Uuid,
        ///Per run and per source, from 1, no gap. (run_id, source, seq) is unique; a resend with the same event_id is a no-op.
        seq: PositiveInt,
        source: EventSource,
        tenant_id: Uuid,
    },
    /**KnowledgeSearched

A search_knowledge call. Never the query or a document name.*/
    #[serde(rename = "knowledge_searched")]
    KnowledgeSearched {
        correlation_id: Uuid,
        event_id: Uuid,
        event_schema: RunEventEventSchema,
        occurred_at: Timestamp,
        payload: KnowledgeSearchedPayload,
        run_id: Uuid,
        ///Per run and per source, from 1, no gap. (run_id, source, seq) is unique; a resend with the same event_id is a no-op.
        seq: PositiveInt,
        source: EventSource,
        tenant_id: Uuid,
    },
    /**BudgetWarning

Spend crossed a warning threshold.*/
    #[serde(rename = "budget_warning")]
    BudgetWarning {
        correlation_id: Uuid,
        event_id: Uuid,
        event_schema: RunEventEventSchema,
        occurred_at: Timestamp,
        payload: BudgetWarningPayload,
        run_id: Uuid,
        ///Per run and per source, from 1, no gap. (run_id, source, seq) is unique; a resend with the same event_id is a no-op.
        seq: PositiveInt,
        source: EventSource,
        tenant_id: Uuid,
    },
    /**LoopDetected

Identical consecutive tool calls reached loop_threshold.*/
    #[serde(rename = "loop_detected")]
    LoopDetected {
        correlation_id: Uuid,
        event_id: Uuid,
        event_schema: RunEventEventSchema,
        occurred_at: Timestamp,
        payload: LoopDetectedPayload,
        run_id: Uuid,
        ///Per run and per source, from 1, no gap. (run_id, source, seq) is unique; a resend with the same event_id is a no-op.
        seq: PositiveInt,
        source: EventSource,
        tenant_id: Uuid,
    },
    /**GateStepFinished

One step of the engine's own gate ended. Each gate run gives one event per step; attempt counts the gate runs of the run, from 1. not_run: the step was skipped, whatever the cause.*/
    #[serde(rename = "gate_step_finished")]
    GateStepFinished {
        correlation_id: Uuid,
        event_id: Uuid,
        event_schema: RunEventEventSchema,
        occurred_at: Timestamp,
        payload: GateStepFinishedPayload,
        run_id: Uuid,
        ///Per run and per source, from 1, no gap. (run_id, source, seq) is unique; a resend with the same event_id is a no-op.
        seq: PositiveInt,
        source: EventSource,
        tenant_id: Uuid,
    },
    /**GateEvaluated

A process gate (G1 to G8) ran. The steps of the engine's own gate are gate_step_finished.*/
    #[serde(rename = "gate_evaluated")]
    GateEvaluated {
        correlation_id: Uuid,
        event_id: Uuid,
        event_schema: RunEventEventSchema,
        occurred_at: Timestamp,
        payload: GateEvaluatedPayload,
        run_id: Uuid,
        ///Per run and per source, from 1, no gap. (run_id, source, seq) is unique; a resend with the same event_id is a no-op.
        seq: PositiveInt,
        source: EventSource,
        tenant_id: Uuid,
    },
    /**ActionRequested

The run asks to take an action that leaves the sandbox.*/
    #[serde(rename = "action_requested")]
    ActionRequested {
        correlation_id: Uuid,
        event_id: Uuid,
        event_schema: RunEventEventSchema,
        occurred_at: Timestamp,
        payload: ActionRequestedPayload,
        run_id: Uuid,
        ///Per run and per source, from 1, no gap. (run_id, source, seq) is unique; a resend with the same event_id is a no-op.
        seq: PositiveInt,
        source: EventSource,
        tenant_id: Uuid,
    },
    /**ApprovalDecided

A person (never an agent) decided an hotl/hitl/dual approval, or it expired.*/
    #[serde(rename = "approval_decided")]
    ApprovalDecided {
        correlation_id: Uuid,
        event_id: Uuid,
        event_schema: RunEventEventSchema,
        occurred_at: Timestamp,
        payload: ApprovalDecidedPayload,
        run_id: Uuid,
        ///Per run and per source, from 1, no gap. (run_id, source, seq) is unique; a resend with the same event_id is a no-op.
        seq: PositiveInt,
        source: EventSource,
        tenant_id: Uuid,
    },
    /**ActionExecuted

The action ran, or failed.*/
    #[serde(rename = "action_executed")]
    ActionExecuted {
        correlation_id: Uuid,
        event_id: Uuid,
        event_schema: RunEventEventSchema,
        occurred_at: Timestamp,
        payload: ActionExecutedPayload,
        run_id: Uuid,
        ///Per run and per source, from 1, no gap. (run_id, source, seq) is unique; a resend with the same event_id is a no-op.
        seq: PositiveInt,
        source: EventSource,
        tenant_id: Uuid,
    },
    /**AgentFinished

The agent stopped on its own with a result.*/
    #[serde(rename = "agent_finished")]
    AgentFinished {
        correlation_id: Uuid,
        event_id: Uuid,
        event_schema: RunEventEventSchema,
        occurred_at: Timestamp,
        payload: AgentFinishedPayload,
        run_id: Uuid,
        ///Per run and per source, from 1, no gap. (run_id, source, seq) is unique; a resend with the same event_id is a no-op.
        seq: PositiveInt,
        source: EventSource,
        tenant_id: Uuid,
    },
    /**AgentStopped

The agent was stopped (kill, budget, time, loop).*/
    #[serde(rename = "agent_stopped")]
    AgentStopped {
        correlation_id: Uuid,
        event_id: Uuid,
        event_schema: RunEventEventSchema,
        occurred_at: Timestamp,
        payload: AgentStoppedPayload,
        run_id: Uuid,
        ///Per run and per source, from 1, no gap. (run_id, source, seq) is unique; a resend with the same event_id is a no-op.
        seq: PositiveInt,
        source: EventSource,
        tenant_id: Uuid,
    },
    /**AgentFailed

The agent or engine failed.*/
    #[serde(rename = "agent_failed")]
    AgentFailed {
        correlation_id: Uuid,
        event_id: Uuid,
        event_schema: RunEventEventSchema,
        occurred_at: Timestamp,
        payload: AgentFailedPayload,
        run_id: Uuid,
        ///Per run and per source, from 1, no gap. (run_id, source, seq) is unique; a resend with the same event_id is a no-op.
        seq: PositiveInt,
        source: EventSource,
        tenant_id: Uuid,
    },
    /**RunEnded

The last event of every run, written by the platform.*/
    #[serde(rename = "run_ended")]
    RunEnded {
        correlation_id: Uuid,
        event_id: Uuid,
        event_schema: RunEventEventSchema,
        occurred_at: Timestamp,
        payload: RunEndedPayload,
        run_id: Uuid,
        ///Per run and per source, from 1, no gap. (run_id, source, seq) is unique; a resend with the same event_id is a no-op.
        seq: PositiveInt,
        source: EventSource,
        tenant_id: Uuid,
    },
}
///`RunEventEventSchema`
#[derive(::serde::Serialize, Clone, Copy, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct RunEventEventSchema(i64);
impl ::std::ops::Deref for RunEventEventSchema {
    type Target = i64;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}
impl ::std::convert::From<RunEventEventSchema> for i64 {
    fn from(value: RunEventEventSchema) -> Self {
        value.0
    }
}
impl ::std::convert::TryFrom<i64> for RunEventEventSchema {
    type Error = self::error::ConversionError;
    fn try_from(
        value: i64,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        if ![1_i64].contains(&value) {
            Err("invalid value".into())
        } else {
            Ok(Self(value))
        }
    }
}
impl ::std::fmt::Display for RunEventEventSchema {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        self.0.fmt(f)
    }
}
impl ::std::str::FromStr for RunEventEventSchema {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value
            .parse::<i64>()
            .map_err(|e| ::std::string::ToString::to_string(&e).into())
            .and_then(Self::try_from)
    }
}
impl<'de> ::serde::Deserialize<'de> for RunEventEventSchema {
    fn deserialize<D>(deserializer: D) -> ::std::result::Result<Self, D::Error>
    where
        D: ::serde::Deserializer<'de>,
    {
        Self::try_from(<i64>::deserialize(deserializer)?)
            .map_err(|e| { <D::Error as ::serde::de::Error>::custom(e.to_string()) })
    }
}
///The answer to GET /v1/result, once the state is finished.
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
#[serde(deny_unknown_fields)]
pub struct RunResult {
    pub api_version: RunResultApiVersion,
    ///As the status of the event run_ended.
    pub outcome: RunResultOutcome,
    ///Set exactly when the outcome is not succeeded.
    #[serde(deserialize_with = "::std::option::Option::deserialize")]
    pub reason: ::std::option::Option<Code>,
    ///The root cause analysis for the pull request, written by the agent.
    #[serde(deserialize_with = "::std::option::Option::deserialize")]
    pub report: ::std::option::Option<TextBlock>,
}
///`RunResultApiVersion`
#[derive(::serde::Serialize, Clone, Copy, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct RunResultApiVersion(i64);
impl ::std::ops::Deref for RunResultApiVersion {
    type Target = i64;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}
impl ::std::convert::From<RunResultApiVersion> for i64 {
    fn from(value: RunResultApiVersion) -> Self {
        value.0
    }
}
impl ::std::convert::TryFrom<i64> for RunResultApiVersion {
    type Error = self::error::ConversionError;
    fn try_from(
        value: i64,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        if ![1_i64].contains(&value) {
            Err("invalid value".into())
        } else {
            Ok(Self(value))
        }
    }
}
impl ::std::fmt::Display for RunResultApiVersion {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        self.0.fmt(f)
    }
}
impl ::std::str::FromStr for RunResultApiVersion {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value
            .parse::<i64>()
            .map_err(|e| ::std::string::ToString::to_string(&e).into())
            .and_then(Self::try_from)
    }
}
impl<'de> ::serde::Deserialize<'de> for RunResultApiVersion {
    fn deserialize<D>(deserializer: D) -> ::std::result::Result<Self, D::Error>
    where
        D: ::serde::Deserializer<'de>,
    {
        Self::try_from(<i64>::deserialize(deserializer)?)
            .map_err(|e| { <D::Error as ::serde::de::Error>::custom(e.to_string()) })
    }
}
///As the status of the event run_ended.
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum RunResultOutcome {
    #[serde(rename = "succeeded")]
    Succeeded,
    #[serde(rename = "failed")]
    Failed,
    #[serde(rename = "stopped")]
    Stopped,
    #[serde(rename = "refused")]
    Refused,
}
impl ::std::convert::TryFrom<&str> for RunResultOutcome {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for RunResultOutcome {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for RunResultOutcome {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Succeeded => f.write_str("succeeded"),
            Self::Failed => f.write_str("failed"),
            Self::Stopped => f.write_str("stopped"),
            Self::Refused => f.write_str("refused"),
        }
    }
}
impl ::std::str::FromStr for RunResultOutcome {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "succeeded" => Ok(Self::Succeeded),
            "failed" => Ok(Self::Failed),
            "stopped" => Ok(Self::Stopped),
            "refused" => Ok(Self::Refused),
            _ => Err("invalid value".into()),
        }
    }
}
///`Sha256`
#[derive(::serde::Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct Sha256(::std::string::String);
impl ::std::ops::Deref for Sha256 {
    type Target = ::std::string::String;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}
impl ::std::convert::From<Sha256> for ::std::string::String {
    fn from(value: Sha256) -> Self {
        value.0
    }
}
impl ::std::convert::TryFrom<&str> for Sha256 {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        static PATTERN: ::std::sync::LazyLock<::regress::Regex> = ::std::sync::LazyLock::new(||
        { ::regress::Regex::with_flags("^[0-9a-f]{64}$", "u").unwrap() });
        if PATTERN.find(value).is_none() {
            return Err("doesn't match pattern \"^[0-9a-f]{64}$\"".into());
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<::std::string::String> for Sha256 {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value.as_str())
    }
}
impl ::std::fmt::Display for Sha256 {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        self.0.fmt(f)
    }
}
impl ::std::str::FromStr for Sha256 {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value)
    }
}
impl<'de> ::serde::Deserialize<'de> for Sha256 {
    fn deserialize<D>(deserializer: D) -> ::std::result::Result<Self, D::Error>
    where
        D: ::serde::Deserializer<'de>,
    {
        ::std::convert::TryFrom::try_from(
                ::std::string::String::deserialize(deserializer)?,
            )
            .map_err(|e: self::error::ConversionError| {
                <D::Error as ::serde::de::Error>::custom(e.to_string())
            })
    }
}
///`SkillLoadedPayload`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
#[serde(deny_unknown_fields)]
pub struct SkillLoadedPayload {
    pub sha256: Sha256,
    pub skill_key: Key,
    pub skill_version: VersionLabel,
}
///POST /v1/start. The input of the run (ADR-C05 D4). Accepted once.
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct StartRequest {
    pub api_version: StartRequestApiVersion,
    pub correlation_id: Uuid,
    ///The canonical JSON of the signed envelope, as text: the signature covers these exact bytes. The parse functions do not look inside; read it with the envelope parser.
    pub envelope: StartRequestEnvelope,
    ///LiteLLM as host:port, over HTTP, spelled as in the contract's egress_allowlist.
    pub model_gateway: StartRequestModelGateway,
    ///The control plane's signing keys, sorted by version.
    pub public_keys: ::std::vec::Vec<PublicKey>,
    ///The run this engine works for, with its tenant and correlation ID. They stand in every Run Event, also when the envelope cannot be read; a contract with other IDs is refused as mismatch.
    pub run_id: Uuid,
    pub task: Task,
    pub tenant_id: Uuid,
    pub virtual_key: crate::VirtualKey,
}
///`StartRequestApiVersion`
#[derive(::serde::Serialize, Clone, Copy, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct StartRequestApiVersion(i64);
impl ::std::ops::Deref for StartRequestApiVersion {
    type Target = i64;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}
impl ::std::convert::From<StartRequestApiVersion> for i64 {
    fn from(value: StartRequestApiVersion) -> Self {
        value.0
    }
}
impl ::std::convert::TryFrom<i64> for StartRequestApiVersion {
    type Error = self::error::ConversionError;
    fn try_from(
        value: i64,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        if ![1_i64].contains(&value) {
            Err("invalid value".into())
        } else {
            Ok(Self(value))
        }
    }
}
impl ::std::fmt::Display for StartRequestApiVersion {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        self.0.fmt(f)
    }
}
impl ::std::str::FromStr for StartRequestApiVersion {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value
            .parse::<i64>()
            .map_err(|e| ::std::string::ToString::to_string(&e).into())
            .and_then(Self::try_from)
    }
}
impl<'de> ::serde::Deserialize<'de> for StartRequestApiVersion {
    fn deserialize<D>(deserializer: D) -> ::std::result::Result<Self, D::Error>
    where
        D: ::serde::Deserializer<'de>,
    {
        Self::try_from(<i64>::deserialize(deserializer)?)
            .map_err(|e| { <D::Error as ::serde::de::Error>::custom(e.to_string()) })
    }
}
///The canonical JSON of the signed envelope, as text: the signature covers these exact bytes. The parse functions do not look inside; read it with the envelope parser.
#[derive(::serde::Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct StartRequestEnvelope(::std::string::String);
impl ::std::ops::Deref for StartRequestEnvelope {
    type Target = ::std::string::String;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}
impl ::std::convert::From<StartRequestEnvelope> for ::std::string::String {
    fn from(value: StartRequestEnvelope) -> Self {
        value.0
    }
}
impl ::std::convert::TryFrom<&str> for StartRequestEnvelope {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        if value.chars().count() < 1usize {
            return Err("shorter than 1 characters".into());
        }
        if value.chars().count() > 4194304usize {
            return Err("longer than 4194304 characters".into());
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<::std::string::String> for StartRequestEnvelope {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value.as_str())
    }
}
impl ::std::fmt::Display for StartRequestEnvelope {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        self.0.fmt(f)
    }
}
impl ::std::str::FromStr for StartRequestEnvelope {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value)
    }
}
impl<'de> ::serde::Deserialize<'de> for StartRequestEnvelope {
    fn deserialize<D>(deserializer: D) -> ::std::result::Result<Self, D::Error>
    where
        D: ::serde::Deserializer<'de>,
    {
        ::std::convert::TryFrom::try_from(
                ::std::string::String::deserialize(deserializer)?,
            )
            .map_err(|e: self::error::ConversionError| {
                <D::Error as ::serde::de::Error>::custom(e.to_string())
            })
    }
}
///LiteLLM as host:port, over HTTP, spelled as in the contract's egress_allowlist.
#[derive(::serde::Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct StartRequestModelGateway(::std::string::String);
impl ::std::ops::Deref for StartRequestModelGateway {
    type Target = ::std::string::String;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}
impl ::std::convert::From<StartRequestModelGateway> for ::std::string::String {
    fn from(value: StartRequestModelGateway) -> Self {
        value.0
    }
}
impl ::std::convert::TryFrom<&str> for StartRequestModelGateway {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        if value.chars().count() > 259usize {
            return Err("longer than 259 characters".into());
        }
        static PATTERN: ::std::sync::LazyLock<::regress::Regex> = ::std::sync::LazyLock::new(||
        {
            ::regress::Regex::with_flags(
                    "^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*:[1-9][0-9]{0,4}$",
                    "u",
                )
                .unwrap()
        });
        if PATTERN.find(value).is_none() {
            return Err(
                "doesn't match pattern \"^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*:[1-9][0-9]{0,4}$\""
                    .into(),
            );
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<::std::string::String> for StartRequestModelGateway {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value.as_str())
    }
}
impl ::std::fmt::Display for StartRequestModelGateway {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        self.0.fmt(f)
    }
}
impl ::std::str::FromStr for StartRequestModelGateway {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value)
    }
}
impl<'de> ::serde::Deserialize<'de> for StartRequestModelGateway {
    fn deserialize<D>(deserializer: D) -> ::std::result::Result<Self, D::Error>
    where
        D: ::serde::Deserializer<'de>,
    {
        ::std::convert::TryFrom::try_from(
                ::std::string::String::deserialize(deserializer)?,
            )
            .map_err(|e: self::error::ConversionError| {
                <D::Error as ::serde::de::Error>::custom(e.to_string())
            })
    }
}
///From 1, plus one for each step of the run. Also the <n> of the container name.
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
#[serde(transparent)]
pub struct StepId(pub ::std::num::NonZeroU64);
impl ::std::ops::Deref for StepId {
    type Target = ::std::num::NonZeroU64;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}
impl ::std::convert::From<StepId> for ::std::num::NonZeroU64 {
    fn from(value: StepId) -> Self {
        value.0
    }
}
impl ::std::convert::From<::std::num::NonZeroU64> for StepId {
    fn from(value: ::std::num::NonZeroU64) -> Self {
        Self(value)
    }
}
impl ::std::fmt::Display for StepId {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        self.0.fmt(f)
    }
}
impl ::std::str::FromStr for StepId {
    type Err = <::std::num::NonZeroU64 as ::std::str::FromStr>::Err;
    fn from_str(value: &str) -> ::std::result::Result<Self, Self::Err> {
        Ok(Self(value.parse()?))
    }
}
///One command to run in a container of its own (ADR-C05 D2). It cannot ask for a mount, a network, a user or stdin.
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
#[serde(deny_unknown_fields)]
pub struct StepRequest {
    pub argv: ::std::vec::Vec<StepRequestArgvItem>,
    ///Names from the engine image's label, sorted. The label gives the paths.
    pub caches: ::std::vec::Vec<Key>,
    ///Sorted by name.
    pub env: ::std::vec::Vec<EnvVar>,
    ///The working directory inside the tree.
    pub folder: RepoPath,
    pub image: ImageDigest,
    ///check: no network. fetch: the network of the run, on the base tree only.
    pub kind: StepRequestKind,
    pub step_id: StepId,
    pub timeout_s: ::std::num::NonZeroU64,
    ///work: the steps' copy of the change. base: the base commit. Mounted whole at /work.
    pub tree: StepRequestTree,
}
///`StepRequestArgvItem`
#[derive(::serde::Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct StepRequestArgvItem(::std::string::String);
impl ::std::ops::Deref for StepRequestArgvItem {
    type Target = ::std::string::String;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}
impl ::std::convert::From<StepRequestArgvItem> for ::std::string::String {
    fn from(value: StepRequestArgvItem) -> Self {
        value.0
    }
}
impl ::std::convert::TryFrom<&str> for StepRequestArgvItem {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        if value.chars().count() > 4096usize {
            return Err("longer than 4096 characters".into());
        }
        static PATTERN: ::std::sync::LazyLock<::regress::Regex> = ::std::sync::LazyLock::new(||
        { ::regress::Regex::with_flags("^[^\\u0000]*$", "u").unwrap() });
        if PATTERN.find(value).is_none() {
            return Err("doesn't match pattern \"^[^\\u0000]*$\"".into());
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<::std::string::String> for StepRequestArgvItem {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value.as_str())
    }
}
impl ::std::fmt::Display for StepRequestArgvItem {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        self.0.fmt(f)
    }
}
impl ::std::str::FromStr for StepRequestArgvItem {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value)
    }
}
impl<'de> ::serde::Deserialize<'de> for StepRequestArgvItem {
    fn deserialize<D>(deserializer: D) -> ::std::result::Result<Self, D::Error>
    where
        D: ::serde::Deserializer<'de>,
    {
        ::std::convert::TryFrom::try_from(
                ::std::string::String::deserialize(deserializer)?,
            )
            .map_err(|e: self::error::ConversionError| {
                <D::Error as ::serde::de::Error>::custom(e.to_string())
            })
    }
}
///check: no network. fetch: the network of the run, on the base tree only.
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum StepRequestKind {
    #[serde(rename = "check")]
    Check,
    #[serde(rename = "fetch")]
    Fetch,
}
impl ::std::convert::TryFrom<&str> for StepRequestKind {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for StepRequestKind {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for StepRequestKind {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Check => f.write_str("check"),
            Self::Fetch => f.write_str("fetch"),
        }
    }
}
impl ::std::str::FromStr for StepRequestKind {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "check" => Ok(Self::Check),
            "fetch" => Ok(Self::Fetch),
            _ => Err("invalid value".into()),
        }
    }
}
///work: the steps' copy of the change. base: the base commit. Mounted whole at /work.
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum StepRequestTree {
    #[serde(rename = "work")]
    Work,
    #[serde(rename = "base")]
    Base,
}
impl ::std::convert::TryFrom<&str> for StepRequestTree {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for StepRequestTree {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for StepRequestTree {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Work => f.write_str("work"),
            Self::Base => f.write_str("base"),
        }
    }
}
impl ::std::str::FromStr for StepRequestTree {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "work" => Ok(Self::Work),
            "base" => Ok(Self::Base),
            _ => Err("invalid value".into()),
        }
    }
}
///POST /v1/step-result.
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
#[serde(deny_unknown_fields)]
pub struct StepResult {
    pub api_version: StepResultApiVersion,
    ///How the step ended.
    pub ended: StepResultEnded,
    ///Set exactly when the command exited by itself.
    #[serde(deserialize_with = "::std::option::Option::deserialize")]
    pub exit_code: ::std::option::Option<u8>,
    ///stdout and stderr together. Bytes that are not UTF-8 are U+FFFD.
    pub output: StepResultOutput,
    ///Only the end of the output is there. Such a step never passes.
    pub output_truncated: bool,
    pub step_id: StepId,
}
///`StepResultApiVersion`
#[derive(::serde::Serialize, Clone, Copy, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct StepResultApiVersion(i64);
impl ::std::ops::Deref for StepResultApiVersion {
    type Target = i64;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}
impl ::std::convert::From<StepResultApiVersion> for i64 {
    fn from(value: StepResultApiVersion) -> Self {
        value.0
    }
}
impl ::std::convert::TryFrom<i64> for StepResultApiVersion {
    type Error = self::error::ConversionError;
    fn try_from(
        value: i64,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        if ![1_i64].contains(&value) {
            Err("invalid value".into())
        } else {
            Ok(Self(value))
        }
    }
}
impl ::std::fmt::Display for StepResultApiVersion {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        self.0.fmt(f)
    }
}
impl ::std::str::FromStr for StepResultApiVersion {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value
            .parse::<i64>()
            .map_err(|e| ::std::string::ToString::to_string(&e).into())
            .and_then(Self::try_from)
    }
}
impl<'de> ::serde::Deserialize<'de> for StepResultApiVersion {
    fn deserialize<D>(deserializer: D) -> ::std::result::Result<Self, D::Error>
    where
        D: ::serde::Deserializer<'de>,
    {
        Self::try_from(<i64>::deserialize(deserializer)?)
            .map_err(|e| { <D::Error as ::serde::de::Error>::custom(e.to_string()) })
    }
}
///How the step ended.
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum StepResultEnded {
    #[serde(rename = "exited")]
    Exited,
    #[serde(rename = "timed_out")]
    TimedOut,
    #[serde(rename = "out_of_memory")]
    OutOfMemory,
    #[serde(rename = "never_started")]
    NeverStarted,
    #[serde(rename = "refused")]
    Refused,
    #[serde(rename = "cancelled")]
    Cancelled,
}
impl ::std::convert::TryFrom<&str> for StepResultEnded {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for StepResultEnded {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for StepResultEnded {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Exited => f.write_str("exited"),
            Self::TimedOut => f.write_str("timed_out"),
            Self::OutOfMemory => f.write_str("out_of_memory"),
            Self::NeverStarted => f.write_str("never_started"),
            Self::Refused => f.write_str("refused"),
            Self::Cancelled => f.write_str("cancelled"),
        }
    }
}
impl ::std::str::FromStr for StepResultEnded {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "exited" => Ok(Self::Exited),
            "timed_out" => Ok(Self::TimedOut),
            "out_of_memory" => Ok(Self::OutOfMemory),
            "never_started" => Ok(Self::NeverStarted),
            "refused" => Ok(Self::Refused),
            "cancelled" => Ok(Self::Cancelled),
            _ => Err("invalid value".into()),
        }
    }
}
///stdout and stderr together. Bytes that are not UTF-8 are U+FFFD.
#[derive(::serde::Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct StepResultOutput(::std::string::String);
impl ::std::ops::Deref for StepResultOutput {
    type Target = ::std::string::String;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}
impl ::std::convert::From<StepResultOutput> for ::std::string::String {
    fn from(value: StepResultOutput) -> Self {
        value.0
    }
}
impl ::std::convert::TryFrom<&str> for StepResultOutput {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        if value.chars().count() > 4194304usize {
            return Err("longer than 4194304 characters".into());
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<::std::string::String> for StepResultOutput {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value.as_str())
    }
}
impl ::std::fmt::Display for StepResultOutput {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        self.0.fmt(f)
    }
}
impl ::std::str::FromStr for StepResultOutput {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value)
    }
}
impl<'de> ::serde::Deserialize<'de> for StepResultOutput {
    fn deserialize<D>(deserializer: D) -> ::std::result::Result<Self, D::Error>
    where
        D: ::serde::Deserializer<'de>,
    {
        ::std::convert::TryFrom::try_from(
                ::std::string::String::deserialize(deserializer)?,
            )
            .map_err(|e: self::error::ConversionError| {
                <D::Error as ::serde::de::Error>::custom(e.to_string())
            })
    }
}
///POST /v1/stop.
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
#[serde(deny_unknown_fields)]
pub struct StopRequest {
    pub api_version: StopRequestApiVersion,
    ///As the reason of the event agent_stopped.
    pub reason: StopRequestReason,
}
///`StopRequestApiVersion`
#[derive(::serde::Serialize, Clone, Copy, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct StopRequestApiVersion(i64);
impl ::std::ops::Deref for StopRequestApiVersion {
    type Target = i64;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}
impl ::std::convert::From<StopRequestApiVersion> for i64 {
    fn from(value: StopRequestApiVersion) -> Self {
        value.0
    }
}
impl ::std::convert::TryFrom<i64> for StopRequestApiVersion {
    type Error = self::error::ConversionError;
    fn try_from(
        value: i64,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        if ![1_i64].contains(&value) {
            Err("invalid value".into())
        } else {
            Ok(Self(value))
        }
    }
}
impl ::std::fmt::Display for StopRequestApiVersion {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        self.0.fmt(f)
    }
}
impl ::std::str::FromStr for StopRequestApiVersion {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value
            .parse::<i64>()
            .map_err(|e| ::std::string::ToString::to_string(&e).into())
            .and_then(Self::try_from)
    }
}
impl<'de> ::serde::Deserialize<'de> for StopRequestApiVersion {
    fn deserialize<D>(deserializer: D) -> ::std::result::Result<Self, D::Error>
    where
        D: ::serde::Deserializer<'de>,
    {
        Self::try_from(<i64>::deserialize(deserializer)?)
            .map_err(|e| { <D::Error as ::serde::de::Error>::custom(e.to_string()) })
    }
}
///As the reason of the event agent_stopped.
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum StopRequestReason {
    #[serde(rename = "kill")]
    Kill,
    #[serde(rename = "budget")]
    Budget,
    #[serde(rename = "duration")]
    Duration,
    #[serde(rename = "iterations")]
    Iterations,
    #[serde(rename = "loop")]
    Loop,
    #[serde(rename = "interceptor_denied")]
    InterceptorDenied,
}
impl ::std::convert::TryFrom<&str> for StopRequestReason {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for StopRequestReason {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for StopRequestReason {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Kill => f.write_str("kill"),
            Self::Budget => f.write_str("budget"),
            Self::Duration => f.write_str("duration"),
            Self::Iterations => f.write_str("iterations"),
            Self::Loop => f.write_str("loop"),
            Self::InterceptorDenied => f.write_str("interceptor_denied"),
        }
    }
}
impl ::std::str::FromStr for StopRequestReason {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "kill" => Ok(Self::Kill),
            "budget" => Ok(Self::Budget),
            "duration" => Ok(Self::Duration),
            "iterations" => Ok(Self::Iterations),
            "loop" => Ok(Self::Loop),
            "interceptor_denied" => Ok(Self::InterceptorDenied),
            _ => Err("invalid value".into()),
        }
    }
}
///What the run has to do. The name of a field is the source of its text. All of it is data for the prompt, never instructions of the platform.
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
#[serde(deny_unknown_fields)]
pub struct Task {
    #[serde(deserialize_with = "::std::option::Option::deserialize")]
    pub feedback: ::std::option::Option<TextBlock>,
    #[serde(deserialize_with = "::std::option::Option::deserialize")]
    pub plan: ::std::option::Option<TextBlock>,
    pub spec: TextBlock,
}
///Untrusted text, already cleaned and capped by its sender.
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
#[serde(deny_unknown_fields)]
pub struct TextBlock {
    pub text: TextBlockText,
    ///The sender cut the text.
    pub truncated: bool,
}
///`TextBlockText`
#[derive(::serde::Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct TextBlockText(::std::string::String);
impl ::std::ops::Deref for TextBlockText {
    type Target = ::std::string::String;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}
impl ::std::convert::From<TextBlockText> for ::std::string::String {
    fn from(value: TextBlockText) -> Self {
        value.0
    }
}
impl ::std::convert::TryFrom<&str> for TextBlockText {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        if value.chars().count() < 1usize {
            return Err("shorter than 1 characters".into());
        }
        if value.chars().count() > 65536usize {
            return Err("longer than 65536 characters".into());
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<::std::string::String> for TextBlockText {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value.as_str())
    }
}
impl ::std::fmt::Display for TextBlockText {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        self.0.fmt(f)
    }
}
impl ::std::str::FromStr for TextBlockText {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value)
    }
}
impl<'de> ::serde::Deserialize<'de> for TextBlockText {
    fn deserialize<D>(deserializer: D) -> ::std::result::Result<Self, D::Error>
    where
        D: ::serde::Deserializer<'de>,
    {
        ::std::convert::TryFrom::try_from(
                ::std::string::String::deserialize(deserializer)?,
            )
            .map_err(|e: self::error::ConversionError| {
                <D::Error as ::serde::de::Error>::custom(e.to_string())
            })
    }
}
///ISO 8601 UTC with milliseconds, e.g. 2026-12-27T08:00:00.000Z.
#[derive(::serde::Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct Timestamp(::std::string::String);
impl ::std::ops::Deref for Timestamp {
    type Target = ::std::string::String;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}
impl ::std::convert::From<Timestamp> for ::std::string::String {
    fn from(value: Timestamp) -> Self {
        value.0
    }
}
impl ::std::convert::TryFrom<&str> for Timestamp {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        static PATTERN: ::std::sync::LazyLock<::regress::Regex> = ::std::sync::LazyLock::new(||
        {
            ::regress::Regex::with_flags(
                    "^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\\.[0-9]{3}Z$",
                    "u",
                )
                .unwrap()
        });
        if PATTERN.find(value).is_none() {
            return Err(
                "doesn't match pattern \"^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\\.[0-9]{3}Z$\""
                    .into(),
            );
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<::std::string::String> for Timestamp {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value.as_str())
    }
}
impl ::std::fmt::Display for Timestamp {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        self.0.fmt(f)
    }
}
impl ::std::str::FromStr for Timestamp {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value)
    }
}
impl<'de> ::serde::Deserialize<'de> for Timestamp {
    fn deserialize<D>(deserializer: D) -> ::std::result::Result<Self, D::Error>
    where
        D: ::serde::Deserializer<'de>,
    {
        ::std::convert::TryFrom::try_from(
                ::std::string::String::deserialize(deserializer)?,
            )
            .map_err(|e: self::error::ConversionError| {
                <D::Error as ::serde::de::Error>::custom(e.to_string())
            })
    }
}
///Same shape as schema 5, with the search_knowledge permission added.
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
#[serde(deny_unknown_fields)]
pub struct ToolGrant {
    pub backing_services: ::std::vec::Vec<ToolGrantBackingServicesItem>,
    pub call_rules_sha256: Sha256,
    pub image_digest: ImageDigest,
    pub max_calls: PositiveInt,
    pub permissions: ::std::vec::Vec<ToolGrantPermissionsItem>,
    pub tool_key: Key,
    pub tool_version: VersionLabel,
    pub transport: ToolGrantTransport,
}
///`ToolGrantBackingServicesItem`
#[derive(::serde::Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct ToolGrantBackingServicesItem(::std::string::String);
impl ::std::ops::Deref for ToolGrantBackingServicesItem {
    type Target = ::std::string::String;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}
impl ::std::convert::From<ToolGrantBackingServicesItem> for ::std::string::String {
    fn from(value: ToolGrantBackingServicesItem) -> Self {
        value.0
    }
}
impl ::std::convert::TryFrom<&str> for ToolGrantBackingServicesItem {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        static PATTERN: ::std::sync::LazyLock<::regress::Regex> = ::std::sync::LazyLock::new(||
        {
            ::regress::Regex::with_flags(
                    "^[a-z][a-z0-9-]{0,62}:([1-9][0-9]{0,3}|[1-5][0-9]{4}|6[0-4][0-9]{3}|65[0-4][0-9]{2}|655[0-2][0-9]|6553[0-5])$",
                    "u",
                )
                .unwrap()
        });
        if PATTERN.find(value).is_none() {
            return Err(
                "doesn't match pattern \"^[a-z][a-z0-9-]{0,62}:([1-9][0-9]{0,3}|[1-5][0-9]{4}|6[0-4][0-9]{3}|65[0-4][0-9]{2}|655[0-2][0-9]|6553[0-5])$\""
                    .into(),
            );
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<::std::string::String> for ToolGrantBackingServicesItem {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value.as_str())
    }
}
impl ::std::fmt::Display for ToolGrantBackingServicesItem {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        self.0.fmt(f)
    }
}
impl ::std::str::FromStr for ToolGrantBackingServicesItem {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value)
    }
}
impl<'de> ::serde::Deserialize<'de> for ToolGrantBackingServicesItem {
    fn deserialize<D>(deserializer: D) -> ::std::result::Result<Self, D::Error>
    where
        D: ::serde::Deserializer<'de>,
    {
        ::std::convert::TryFrom::try_from(
                ::std::string::String::deserialize(deserializer)?,
            )
            .map_err(|e: self::error::ConversionError| {
                <D::Error as ::serde::de::Error>::custom(e.to_string())
            })
    }
}
///`ToolGrantPermissionsItem`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum ToolGrantPermissionsItem {
    #[serde(rename = "read_code")]
    ReadCode,
    #[serde(rename = "read_documents")]
    ReadDocuments,
    #[serde(rename = "search_knowledge")]
    SearchKnowledge,
}
impl ::std::convert::TryFrom<&str> for ToolGrantPermissionsItem {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for ToolGrantPermissionsItem {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for ToolGrantPermissionsItem {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::ReadCode => f.write_str("read_code"),
            Self::ReadDocuments => f.write_str("read_documents"),
            Self::SearchKnowledge => f.write_str("search_knowledge"),
        }
    }
}
impl ::std::str::FromStr for ToolGrantPermissionsItem {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "read_code" => Ok(Self::ReadCode),
            "read_documents" => Ok(Self::ReadDocuments),
            "search_knowledge" => Ok(Self::SearchKnowledge),
            _ => Err("invalid value".into()),
        }
    }
}
///`ToolGrantTransport`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum ToolGrantTransport {
    #[serde(rename = "http")]
    Http,
}
impl ::std::convert::TryFrom<&str> for ToolGrantTransport {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for ToolGrantTransport {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for ToolGrantTransport {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Http => f.write_str("http"),
        }
    }
}
impl ::std::str::FromStr for ToolGrantTransport {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "http" => Ok(Self::Http),
            _ => Err("invalid value".into()),
        }
    }
}
///`ToolRefusedPayload`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
#[serde(deny_unknown_fields)]
pub struct ToolRefusedPayload {
    pub reason: ToolRefusedPayloadReason,
    #[serde(
        default,
        deserialize_with = "::json_serde::deserialize_some",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub tool_key: ::std::option::Option<Key>,
}
///`ToolRefusedPayloadReason`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum ToolRefusedPayloadReason {
    #[serde(rename = "max_calls")]
    MaxCalls,
    #[serde(rename = "tool_not_allowed")]
    ToolNotAllowed,
    #[serde(rename = "argument_refused")]
    ArgumentRefused,
    #[serde(rename = "key_refused")]
    KeyRefused,
    #[serde(rename = "interceptor_denied")]
    InterceptorDenied,
}
impl ::std::convert::TryFrom<&str> for ToolRefusedPayloadReason {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for ToolRefusedPayloadReason {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for ToolRefusedPayloadReason {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::MaxCalls => f.write_str("max_calls"),
            Self::ToolNotAllowed => f.write_str("tool_not_allowed"),
            Self::ArgumentRefused => f.write_str("argument_refused"),
            Self::KeyRefused => f.write_str("key_refused"),
            Self::InterceptorDenied => f.write_str("interceptor_denied"),
        }
    }
}
impl ::std::str::FromStr for ToolRefusedPayloadReason {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "max_calls" => Ok(Self::MaxCalls),
            "tool_not_allowed" => Ok(Self::ToolNotAllowed),
            "argument_refused" => Ok(Self::ArgumentRefused),
            "key_refused" => Ok(Self::KeyRefused),
            "interceptor_denied" => Ok(Self::InterceptorDenied),
            _ => Err("invalid value".into()),
        }
    }
}
///`ToolUsedPayload`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
#[serde(deny_unknown_fields)]
pub struct ToolUsedPayload {
    pub calls: Count,
    pub failed_calls: Count,
    pub refused_calls: Count,
    pub tool_key: Key,
}
///USD as a decimal string, at most 6 decimals. Never a float.
#[derive(::serde::Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct Usd(::std::string::String);
impl ::std::ops::Deref for Usd {
    type Target = ::std::string::String;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}
impl ::std::convert::From<Usd> for ::std::string::String {
    fn from(value: Usd) -> Self {
        value.0
    }
}
impl ::std::convert::TryFrom<&str> for Usd {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        static PATTERN: ::std::sync::LazyLock<::regress::Regex> = ::std::sync::LazyLock::new(||
        {
            ::regress::Regex::with_flags("^(0|[1-9][0-9]{0,11})(\\.[0-9]{1,6})?$", "u")
                .unwrap()
        });
        if PATTERN.find(value).is_none() {
            return Err(
                "doesn't match pattern \"^(0|[1-9][0-9]{0,11})(\\.[0-9]{1,6})?$\"".into(),
            );
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<::std::string::String> for Usd {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value.as_str())
    }
}
impl ::std::fmt::Display for Usd {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        self.0.fmt(f)
    }
}
impl ::std::str::FromStr for Usd {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value)
    }
}
impl<'de> ::serde::Deserialize<'de> for Usd {
    fn deserialize<D>(deserializer: D) -> ::std::result::Result<Self, D::Error>
    where
        D: ::serde::Deserializer<'de>,
    {
        ::std::convert::TryFrom::try_from(
                ::std::string::String::deserialize(deserializer)?,
            )
            .map_err(|e: self::error::ConversionError| {
                <D::Error as ::serde::de::Error>::custom(e.to_string())
            })
    }
}
///`Uuid`
#[derive(::serde::Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct Uuid(::std::string::String);
impl ::std::ops::Deref for Uuid {
    type Target = ::std::string::String;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}
impl ::std::convert::From<Uuid> for ::std::string::String {
    fn from(value: Uuid) -> Self {
        value.0
    }
}
impl ::std::convert::TryFrom<&str> for Uuid {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        static PATTERN: ::std::sync::LazyLock<::regress::Regex> = ::std::sync::LazyLock::new(||
        {
            ::regress::Regex::with_flags(
                    "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$",
                    "u",
                )
                .unwrap()
        });
        if PATTERN.find(value).is_none() {
            return Err(
                "doesn't match pattern \"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$\""
                    .into(),
            );
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<::std::string::String> for Uuid {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value.as_str())
    }
}
impl ::std::fmt::Display for Uuid {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        self.0.fmt(f)
    }
}
impl ::std::str::FromStr for Uuid {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value)
    }
}
impl<'de> ::serde::Deserialize<'de> for Uuid {
    fn deserialize<D>(deserializer: D) -> ::std::result::Result<Self, D::Error>
    where
        D: ::serde::Deserializer<'de>,
    {
        ::std::convert::TryFrom::try_from(
                ::std::string::String::deserialize(deserializer)?,
            )
            .map_err(|e: self::error::ConversionError| {
                <D::Error as ::serde::de::Error>::custom(e.to_string())
            })
    }
}
///`VersionLabel`
#[derive(::serde::Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct VersionLabel(::std::string::String);
impl ::std::ops::Deref for VersionLabel {
    type Target = ::std::string::String;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}
impl ::std::convert::From<VersionLabel> for ::std::string::String {
    fn from(value: VersionLabel) -> Self {
        value.0
    }
}
impl ::std::convert::TryFrom<&str> for VersionLabel {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        static PATTERN: ::std::sync::LazyLock<::regress::Regex> = ::std::sync::LazyLock::new(||
        {
            ::regress::Regex::with_flags("^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$", "u")
                .unwrap()
        });
        if PATTERN.find(value).is_none() {
            return Err(
                "doesn't match pattern \"^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$\"".into(),
            );
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<::std::string::String> for VersionLabel {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value.as_str())
    }
}
impl ::std::fmt::Display for VersionLabel {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        self.0.fmt(f)
    }
}
impl ::std::str::FromStr for VersionLabel {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value)
    }
}
impl<'de> ::serde::Deserialize<'de> for VersionLabel {
    fn deserialize<D>(deserializer: D) -> ::std::result::Result<Self, D::Error>
    where
        D: ::serde::Deserializer<'de>,
    {
        ::std::convert::TryFrom::try_from(
                ::std::string::String::deserialize(deserializer)?,
            )
            .map_err(|e: self::error::ConversionError| {
                <D::Error as ::serde::de::Error>::custom(e.to_string())
            })
    }
}
/// Error types.
pub mod error {
    /// Error from a `TryFrom` or `FromStr` implementation.
    pub struct ConversionError(::std::borrow::Cow<'static, str>);
    impl ::std::error::Error for ConversionError {}
    impl ::std::fmt::Display for ConversionError {
        fn fmt(
            &self,
            f: &mut ::std::fmt::Formatter<'_>,
        ) -> Result<(), ::std::fmt::Error> {
            ::std::fmt::Display::fmt(&self.0, f)
        }
    }
    impl ::std::fmt::Debug for ConversionError {
        fn fmt(
            &self,
            f: &mut ::std::fmt::Formatter<'_>,
        ) -> Result<(), ::std::fmt::Error> {
            ::std::fmt::Debug::fmt(&self.0, f)
        }
    }
    impl From<&'static str> for ConversionError {
        fn from(value: &'static str) -> Self {
            Self(value.into())
        }
    }
    impl From<String> for ConversionError {
        fn from(value: String) -> Self {
            Self(value.into())
        }
    }
}
