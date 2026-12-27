//! The engine must agree with `contracts/scripts/check.mjs` on every shared fixture: both sides
//! are held to the result the fixture names in `_expect` (none for `valid/`).

use provex_contract::{
    ParseError, RUN_CONTRACT_SCHEMA_VERSION, RUN_EVENT_SCHEMA_VERSION, parse_contract,
    parse_envelope, parse_event,
};
use serde_json::Value;
use std::fs;
use std::path::PathBuf;

fn fixtures(dir: &str) -> Vec<(String, Value)> {
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../../contracts/fixtures")
        .join(dir);
    let mut out: Vec<_> = fs::read_dir(&root)
        .unwrap_or_else(|e| panic!("read {}: {e}", root.display()))
        .map(|entry| entry.expect("dir entry").path())
        .filter(|p| p.extension().is_some_and(|x| x == "json"))
        .map(|p| {
            let name = p.file_name().expect("name").to_string_lossy().into_owned();
            let text = fs::read_to_string(&p).expect("read fixture");
            (name, serde_json::from_str(&text).expect("fixture is JSON"))
        })
        .collect();
    out.sort_by(|a, b| a.0.cmp(&b.0));
    assert!(!out.is_empty(), "no fixtures in {dir}");
    out
}

/// The result in the vocabulary of `_expect`: `None`, `schema` or an invariant code.
fn outcome(name: &str, value: &Value) -> Option<String> {
    let json = serde_json::to_vec(value).expect("serialize");
    let result = if name.starts_with("event") {
        parse_event(&json).map(drop)
    } else if name.starts_with("envelope") {
        parse_envelope(&json).map(drop)
    } else {
        parse_contract(&json).map(drop)
    };
    match result {
        Ok(()) => None,
        Err(ParseError::Schema { .. }) => Some("schema".to_owned()),
        Err(ParseError::Invariant(i)) => Some(i.code().to_owned()),
        Err(other) => panic!("{name}: {other}"),
    }
}

#[test]
fn valid_fixtures_are_accepted() {
    for (name, value) in fixtures("valid") {
        assert_eq!(outcome(&name, &value), None, "{name}");
    }
}

#[test]
fn invalid_fixtures_fail_with_the_expected_code() {
    for (name, mut value) in fixtures("invalid") {
        let expect = value
            .as_object_mut()
            .and_then(|o| o.remove("_expect"))
            .unwrap_or_else(|| panic!("{name}: no _expect"));
        assert_eq!(outcome(&name, &value).as_deref(), expect.as_str(), "{name}");
    }
}

/// The signature and the fingerprint cover canonical bytes, so a round trip must lose nothing.
#[test]
fn types_round_trip_without_loss() {
    for (name, value) in fixtures("valid") {
        let json = serde_json::to_vec(&value).expect("serialize");
        let back = if name.starts_with("event") {
            serde_json::to_value(parse_event(&json).expect(&name))
        } else if name.starts_with("envelope") {
            serde_json::to_value(parse_envelope(&json).expect(&name))
        } else {
            serde_json::to_value(parse_contract(&json).expect(&name))
        };
        assert_eq!(back.expect("serialize"), value, "{name}");
    }
}

#[test]
fn an_envelope_with_a_broken_contract_is_refused() {
    let (_, mut envelope) = fixtures("valid")
        .into_iter()
        .find(|(name, _)| name.starts_with("envelope"))
        .expect("envelope fixture");
    envelope["contract"]["expires_at"] = envelope["contract"]["issued_at"].clone();
    assert_eq!(outcome("envelope", &envelope).as_deref(), Some("I12"));
}

/// Errors reach logs and Run Events, which must not carry contract content.
#[test]
fn errors_do_not_quote_the_document() {
    let (_, mut contract) = fixtures("valid").remove(0);
    contract["repo"] = "secret value".into();
    let err = parse_contract(&serde_json::to_vec(&contract).expect("serialize")).unwrap_err();
    assert!(err.to_string().contains("pattern"), "{err}");
    for text in [err.to_string(), format!("{err:?}")] {
        assert!(!text.contains("secret"), "{text}");
    }
    let err = parse_contract(b"{\"secret").unwrap_err();
    assert!(matches!(err, ParseError::Json { .. }));
}

#[test]
fn the_version_constants_match_the_fixtures() {
    for (name, value) in fixtures("valid") {
        let (found, expected) = if name.starts_with("event") {
            (&value["event_schema"], RUN_EVENT_SCHEMA_VERSION)
        } else if name.starts_with("envelope") {
            (
                &value["contract"]["schema_version"],
                RUN_CONTRACT_SCHEMA_VERSION,
            )
        } else {
            (&value["schema_version"], RUN_CONTRACT_SCHEMA_VERSION)
        };
        assert_eq!(found.as_u64(), Some(expected), "{name}");
    }
}

/// README section 4: spellings that JSON allows but the control plane never writes are refused,
/// although the TypeScript checker accepts them.
#[test]
fn spellings_outside_canonical_json_are_refused() {
    let (_, contract) = fixtures("valid").remove(0);
    let text = serde_json::to_string(&contract).expect("serialize");
    let replace = |from: &str, to: &str| {
        assert!(text.contains(from), "{from}");
        parse_contract(text.replacen(from, to, 1).as_bytes()).unwrap_err()
    };
    let iterations = "\"max_iterations\":60";
    for spelling in ["60.0", "6e1"] {
        let error = replace(iterations, &format!("\"max_iterations\":{spelling}"));
        assert_eq!(error, ParseError::Types, "{spelling}");
    }
    assert_eq!(replace("\"order\":0", "\"order\":-0"), ParseError::Types);
    let error = replace("contracts/schema/*.json", "a\\ud800");
    assert!(matches!(error, ParseError::Json { .. }), "{error}");
}
