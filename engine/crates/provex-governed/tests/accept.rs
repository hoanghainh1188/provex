//! ADR-C04 D2 to D5: what the governed mode accepts, and the reason it gives for the rest. The
//! contracts are the shared fixtures, signed here with a key made for the test.

use std::fs;
use std::path::PathBuf;
use std::time::Duration;

use aws_lc_rs::signature::{Ed25519KeyPair, KeyPair};
use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use provex_governed::{MAX_ENVELOPE_BYTES, RejectReason, VerifyingKeys, accept};
use serde_json::{Value, json};

/// 2026-12-27T08:00:00Z and 10:00:00Z, the validity of every valid fixture.
const ISSUED_MS: i64 = 1_798_358_400_000;
const EXPIRES_MS: i64 = ISSUED_MS + 2 * 60 * 60 * 1000;
const NOW_MS: i64 = ISSUED_MS + 1;

fn fixtures(dir: &str) -> Vec<(String, Value)> {
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../../contracts/fixtures")
        .join(dir);
    let mut out: Vec<_> = fs::read_dir(&root)
        .expect("fixtures")
        .map(|entry| entry.expect("dir entry").path())
        .filter_map(|p| {
            let name = p.file_name()?.to_string_lossy().into_owned();
            let text = fs::read(&p).expect("read fixture");
            name.starts_with("contract-")
                .then(|| (name, serde_json::from_slice(&text).expect("JSON")))
        })
        .collect();
    out.sort_by(|a, b| a.0.cmp(&b.0));
    assert!(!out.is_empty(), "no contracts in {dir}");
    out
}

fn a_contract() -> Value {
    fixtures("valid").remove(0).1
}

struct Signer(Ed25519KeyPair);

impl Signer {
    fn new() -> Self {
        Self(Ed25519KeyPair::generate().expect("key"))
    }

    fn keys(&self, version: u32) -> VerifyingKeys {
        let key = STANDARD.encode(self.0.public_key().as_ref());
        let file = json!({ version.to_string(): key }).to_string();
        VerifyingKeys::from_json(file.as_bytes()).expect("keys")
    }

    fn signature(&self, version: u32, bytes: &[u8]) -> String {
        let signature = STANDARD.encode(self.0.sign(bytes).as_ref());
        format!("vault:v{version}:{signature}")
    }

    /// The envelope the control plane writes, with `contract` as the signed bytes.
    fn envelope_of(&self, contract: &[u8]) -> Vec<u8> {
        let mut out = b"{\"contract\":".to_vec();
        out.extend_from_slice(contract);
        out.extend_from_slice(
            format!(",\"signature\":\"{}\"}}", self.signature(1, contract)).as_bytes(),
        );
        out
    }

    fn envelope(&self, contract: &Value) -> Vec<u8> {
        self.envelope_of(&canonical(contract))
    }
}

fn canonical(value: &Value) -> Vec<u8> {
    serde_json_canonicalizer::to_vec(value).expect("canonical JSON")
}

/// The reason `envelope` is refused for, or `None`.
fn reason(signer: &Signer, envelope: &[u8], now_ms: i64) -> Option<RejectReason> {
    accept(envelope, &signer.keys(1), now_ms).err()
}

#[test]
fn every_valid_contract_is_accepted() {
    let signer = Signer::new();
    for (name, contract) in fixtures("valid") {
        let accepted = accept(&signer.envelope(&contract), &signer.keys(1), NOW_MS)
            .unwrap_or_else(|reason| panic!("{name}: {reason}"));
        let read = serde_json::to_value(accepted.contract()).expect("serialize");
        assert_eq!(read, contract, "{name}");
    }
}

#[test]
fn every_invalid_contract_is_refused_with_its_reason() {
    let signer = Signer::new();
    for (name, mut contract) in fixtures("invalid") {
        let expect = contract
            .as_object_mut()
            .and_then(|o| o.remove("_expect"))
            .unwrap_or_else(|| panic!("{name}: no _expect"));
        let expected = match (name.as_str(), expect.as_str()) {
            ("contract-v5-schema.json", _) => RejectReason::SchemaUnsupported,
            (_, Some("I3")) => RejectReason::FingerprintMismatch,
            _ => RejectReason::Malformed,
        };
        let got = reason(&signer, &signer.envelope(&contract), NOW_MS);
        assert_eq!(got, Some(expected), "{name}");
    }
}

#[test]
fn the_limits_are_the_contracts() {
    let signer = Signer::new();
    let accepted =
        accept(&signer.envelope(&a_contract()), &signer.keys(1), NOW_MS).expect("accepted");
    let limits = accepted.limits();
    assert_eq!(limits.budget.max_cost_usd, 2.5);
    assert_eq!(limits.budget.max_model_calls, 60);
    assert_eq!(limits.max_duration, Duration::from_secs(45 * 60));
    assert_eq!(limits.loop_threshold, 5);
}

#[test]
fn a_signature_by_another_key_or_version_is_refused() {
    let (signer, other) = (Signer::new(), Signer::new());
    let envelope = signer.envelope(&a_contract());
    let refused = |keys| accept(&envelope, &keys, NOW_MS).err();
    assert_eq!(refused(signer.keys(1)), None);
    assert_eq!(refused(other.keys(1)), Some(RejectReason::BadSignature));
    assert_eq!(refused(signer.keys(2)), Some(RejectReason::BadSignature));
}

/// The shared envelope is written for reading and its signature is made up. Its contract is good.
#[test]
fn the_shared_envelope_holds_once_it_is_signed() {
    let signer = Signer::new();
    let path = "../../../contracts/fixtures/valid/envelope.json";
    let file = fs::read(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(path)).expect("fixture");
    let refused = accept(&file, &signer.keys(3), NOW_MS).err();
    assert_eq!(refused, Some(RejectReason::BadSignature));
    let envelope: Value = serde_json::from_slice(&file).expect("JSON");
    let signed = signer.envelope(&envelope["contract"]);
    assert_eq!(reason(&signer, &signed, NOW_MS), None);
}

/// The file is built and signed by the control plane's own code:
/// `platform/tests/run-contract/engine-contract.test.ts` fails when it would write other bytes.
#[test]
fn the_engine_accepts_what_the_control_plane_signs() {
    let read = |name: &str| {
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        fs::read(root.join("../../../contracts/fixtures/signed").join(name)).expect("fixture")
    };
    let keys = VerifyingKeys::from_json(&read("keys.json")).expect("keys");
    let envelope = read("envelope.json");
    accept(&envelope, &keys, NOW_MS).unwrap_or_else(|reason| panic!("refused: {reason}"));

    // Every byte of the contract counts. The letter case keeps the JSON readable, so the answer
    // comes from the signature and not from the parser.
    let start = b"{\"contract\":".len();
    let end = envelope
        .windows(b",\"signature\":".len())
        .position(|part| part == b",\"signature\":")
        .expect("signature");
    let letters: Vec<usize> = (start..end)
        .filter(|&at| envelope[at].is_ascii_alphabetic())
        .collect();
    assert!(letters.len() > 500, "{}", letters.len());
    for at in letters {
        // Not a string: `Null` is no JSON.
        if word_at(&envelope, at) == b"null" {
            continue;
        }
        let mut changed = envelope.clone();
        changed[at] ^= 0x20;
        let refused = accept(&changed, &keys, NOW_MS).err();
        assert_eq!(refused, Some(RejectReason::BadSignature), "byte {at}");
    }
}

/// The letters around `at`.
fn word_at(text: &[u8], at: usize) -> &[u8] {
    let is_end = |byte: &u8| !byte.is_ascii_alphabetic();
    let start = text[..at].iter().rposition(is_end).map_or(0, |i| i + 1);
    let end = text[at..]
        .iter()
        .position(is_end)
        .map_or(text.len(), |i| at + i);
    &text[start..end]
}

/// Only the exact bytes that were signed count: another spelling of the same contract is refused.
#[test]
fn the_signature_covers_the_bytes_of_the_file() {
    let signer = Signer::new();
    let contract = a_contract();
    let signature = signer.signature(1, &canonical(&contract));
    let pretty = serde_json::to_vec_pretty(&json!({"contract": contract, "signature": signature}))
        .expect("serialize");
    assert_eq!(
        reason(&signer, &pretty, NOW_MS),
        Some(RejectReason::BadSignature)
    );

    let changed = String::from_utf8(signer.envelope(&contract)).expect("UTF-8");
    let changed = changed.replace("\"max_iterations\":60", "\"max_iterations\":61");
    assert_eq!(
        reason(&signer, changed.as_bytes(), NOW_MS),
        Some(RejectReason::BadSignature)
    );
}

/// An unsigned contract gets the same answer whatever it holds: nothing in it was looked at.
#[test]
fn nothing_unsigned_is_read() {
    let signer = Signer::new();
    let other = Signer::new();
    for (name, contract) in fixtures("invalid") {
        let got = reason(&signer, &other.envelope(&contract), NOW_MS);
        assert_eq!(got, Some(RejectReason::BadSignature), "{name}");
    }
}

#[test]
fn an_envelope_of_the_wrong_shape_is_malformed() {
    let signer = Signer::new();
    let contract = String::from_utf8(canonical(&a_contract())).expect("UTF-8");
    let signature = signer.signature(1, contract.as_bytes());
    let good = format!("{{\"contract\":{contract},\"signature\":\"{signature}\"}}");
    assert_eq!(reason(&signer, good.as_bytes(), NOW_MS), None);

    let raw = signature.rsplit(':').next().expect("base64");
    let too_long = format!("{good}{}", " ".repeat(MAX_ENVELOPE_BYTES));
    for (what, envelope) in [
        ("empty", String::new()),
        ("not JSON", "{".to_owned()),
        ("text after it", format!("{good}x")),
        ("no signature", format!("{{\"contract\":{contract}}}")),
        ("no contract", format!("{{\"signature\":\"{signature}\"}}")),
        ("an array", format!("[{contract},\"{signature}\"]")),
        (
            "an unknown field",
            good.replacen('{', "{\"note\":\"x\",", 1),
        ),
        (
            "two contracts",
            good.replacen('{', &format!("{{\"contract\":{contract},"), 1),
        ),
        (
            "two signatures",
            good.replacen('{', &format!("{{\"signature\":\"{signature}\","), 1),
        ),
        ("no vault prefix", good.replace("vault:v1:", "")),
        ("no version", good.replace("vault:v1:", "vault:")),
        ("version 0", good.replace("vault:v1:", "vault:v0:")),
        ("not base64", good.replace(raw, "A")),
        ("too long", too_long),
    ] {
        let got = reason(&signer, envelope.as_bytes(), NOW_MS);
        assert_eq!(got, Some(RejectReason::Malformed), "{what}");
    }
}

/// The signer is trusted to sign, not to be right: signed bytes are still checked in full.
#[test]
fn signed_bytes_that_are_no_contract_are_refused() {
    let signer = Signer::new();
    let text = String::from_utf8(canonical(&a_contract())).expect("UTF-8");
    let with = |version: &str| text.replace("\"schema_version\":6", version);
    for (signed, expected) in [
        ("null".to_owned(), RejectReason::Malformed),
        ("{}".to_owned(), RejectReason::Malformed),
        (with("\"schema_version\":\"6\""), RejectReason::Malformed),
        (with("\"schema_version\":6.0"), RejectReason::Malformed),
        (
            with("\"schema_version\":7"),
            RejectReason::SchemaUnsupported,
        ),
        // The version comes first: a later schema may have any shape.
        (
            "{\"schema_version\":7}".to_owned(),
            RejectReason::SchemaUnsupported,
        ),
    ] {
        let got = reason(&signer, &signer.envelope_of(signed.as_bytes()), NOW_MS);
        assert_eq!(got, Some(expected), "{signed:.40}");
    }
}

#[test]
fn a_contract_for_another_agent_is_a_mismatch() {
    let signer = Signer::new();
    for adapter in ["openhands", "opencode"] {
        let mut contract = a_contract();
        contract["agent"]["adapter"] = adapter.into();
        let got = reason(&signer, &signer.envelope(&contract), NOW_MS);
        assert_eq!(got, Some(RejectReason::Mismatch), "{adapter}");
    }
}

#[test]
fn a_contract_holds_from_issue_until_just_before_expiry() {
    let signer = Signer::new();
    let envelope = signer.envelope(&a_contract());
    for (now_ms, expected) in [
        (ISSUED_MS - 1, Some(RejectReason::NotYetValid)),
        (ISSUED_MS, None),
        (EXPIRES_MS - 1, None),
        (EXPIRES_MS, Some(RejectReason::Expired)),
    ] {
        assert_eq!(reason(&signer, &envelope, now_ms), expected, "{now_ms}");
    }
}

#[test]
fn a_key_file_must_hold_ed25519_keys_by_version() {
    let key = STANDARD.encode([7; 32]);
    let error = |json: String| VerifyingKeys::from_json(json.as_bytes()).err();
    assert_eq!(error(format!("{{\"1\":\"{key}\",\"12\":\"{key}\"}}")), None);
    for bad in [
        "".to_owned(),
        "[]".to_owned(),
        "{}".to_owned(),
        "{\"1\":7}".to_owned(),
        "{\"1\":\"not base64\"}".to_owned(),
        format!("{{\"1\":\"{}\"}}", STANDARD.encode([7; 31])),
        format!("{{\"0\":\"{key}\"}}"),
        format!("{{\"01\":\"{key}\"}}"),
        format!("{{\"v1\":\"{key}\"}}"),
        format!("{{\"1\":\"{key}\",\"1\":\"{key}\"}}"),
    ] {
        let error = error(bad.clone()).unwrap_or_else(|| panic!("{bad} was read"));
        assert!(!error.to_string().contains(&key), "{error}");
    }
}
