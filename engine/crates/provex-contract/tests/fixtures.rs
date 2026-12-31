//! The engine must agree with `contracts/scripts/check.mjs` on every shared fixture: both sides
//! are held to the result the fixture names in `_expect` (none for `valid/`).

use provex_contract::{
    ENGINE_API_VERSION, EngineApiBody, ParseError, RUN_CONTRACT_SCHEMA_VERSION,
    RUN_EVENT_SCHEMA_VERSION, parse_contract, parse_envelope, parse_event, parse_poll_request,
    parse_poll_response, parse_run_result, parse_start_request, parse_step_result,
    parse_stop_request,
};
use serde::Serialize;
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

fn back<T: Serialize>(document: T) -> Value {
    serde_json::to_value(document).expect("serialize")
}

/// Parses a document by the kind in its fixture name and writes the types back to JSON.
fn read(name: &str, value: &Value) -> Result<Value, ParseError> {
    let json = serde_json::to_vec(value).expect("serialize");
    match name.split(['-', '.']).next().expect("a kind") {
        "contract" => parse_contract(&json).map(back),
        "envelope" => parse_envelope(&json).map(back),
        "event" => parse_event(&json).map(back),
        "start_request" => parse_start_request(&json).map(back),
        "poll_request" => parse_poll_request(&json).map(back),
        "poll_response" => parse_poll_response(&json).map(back),
        "step_result" => parse_step_result(&json).map(back),
        "stop_request" => parse_stop_request(&json).map(back),
        "run_result" => parse_run_result(&json).map(back),
        kind => panic!("{name}: unknown kind {kind}"),
    }
}

/// The result in the vocabulary of `_expect`: `None`, `size`, `schema` or an invariant code.
fn outcome(name: &str, value: &Value) -> Option<String> {
    match read(name, value) {
        Ok(_) => None,
        Err(ParseError::Size { .. }) => Some("size".to_owned()),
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
        assert_eq!(read(&name, &value).expect(&name), value, "{name}");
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
        } else if name.starts_with("contract") {
            (&value["schema_version"], RUN_CONTRACT_SCHEMA_VERSION)
        } else {
            (&value["api_version"], ENGINE_API_VERSION)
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

/// A body that is too large is refused before it is read as JSON.
#[test]
fn the_size_of_an_engine_api_body_is_checked_first() {
    let max_bytes = EngineApiBody::PollRequest.max_bytes();
    let mut body = br#"{"api_version":1,"last_seq":0}"#.to_vec();
    body.resize(max_bytes, b' ');
    assert_eq!(*parse_poll_request(&body).expect("fits").last_seq, 0);
    body.push(b' ');
    let too_large = ParseError::Size { max_bytes };
    assert_eq!(parse_poll_request(&body).unwrap_err(), too_large);
    assert_eq!(
        parse_poll_request(&vec![b'x'; max_bytes + 1]).unwrap_err(),
        too_large
    );
}

/// Each body has its own limit and validator, whatever the order of the table.
#[test]
fn every_engine_api_body_has_the_limit_of_its_schema() {
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../../contracts/schema/engine-api.v1.schema.json"
    );
    let text = fs::read_to_string(path).expect("read schema");
    let schema: Value = serde_json::from_str(&text).expect("schema is JSON");
    let defs = schema["$defs"].as_object().expect("$defs");
    let limited = defs.values().filter(|d| d.get("x-max-bytes").is_some());
    assert_eq!(limited.count(), EngineApiBody::ALL.len());
    for body in EngineApiBody::ALL {
        let expected = defs[body.name()]["x-max-bytes"].as_u64();
        assert_eq!(
            u64::try_from(body.max_bytes()).ok(),
            expected,
            "{}",
            body.name()
        );
    }
}

fn fixture(name: &str) -> Value {
    let (_, value) = fixtures("valid")
        .into_iter()
        .find(|(found, _)| found.trim_end_matches(".json") == name)
        .expect(name);
    value
}

#[test]
fn the_virtual_key_is_not_in_the_debug_output() {
    let json = serde_json::to_vec(&fixture("start_request")).expect("serialize");
    let start = parse_start_request(&json).expect("valid");
    assert_eq!(start.virtual_key.expose(), "sk-fixture-not-a-key");
    assert!(!format!("{start:?}").contains("sk-fixture"));
}

#[test]
fn errors_do_not_quote_an_engine_api_body() {
    let mut start = fixture("start_request");
    start["virtual_key"] = "SECRET key".into();
    let mut poll = fixture("poll_response");
    poll["step"]["env"][0]["name"] = "SECRET".into();
    poll["step"]["env"][1]["name"] = "SECRET".into();
    let mut step = fixture("step_result");
    step["output"] = "SECRET".into();
    step["SECRET"] = 1.into();
    for (name, value) in [
        ("start_request", start),
        ("poll_response", poll),
        ("step_result", step),
    ] {
        let error = read(name, &value).expect_err(name);
        assert!(
            !format!("{error} {error:?}").contains("SECRET"),
            "{name}: {error:?}"
        );
    }
}

/// No fixture file can hold it: `serde_json` cannot read such a file either.
#[test]
fn a_text_cut_inside_an_emoji_is_refused() {
    let mut body = fixture("step_result");
    body["output"] = "CUT".into();
    let text = body.to_string().replace("CUT", "\\ude00 done");
    let error = parse_step_result(text.as_bytes()).unwrap_err();
    assert!(matches!(error, ParseError::Json { .. }), "{error}");
}

/// The two rules whose fixture would be a file of 4 MiB.
#[test]
fn the_longest_texts_pass_and_one_character_more_does_not() {
    const MAX: usize = 4 * 1024 * 1024;
    for (name, field) in [("step_result", "output"), ("start_request", "envelope")] {
        let mut body = fixture(name);
        body[field] = "\u{1}".repeat(MAX).into();
        assert_eq!(outcome(name, &body), None, "{name}");
        body[field] = "x".repeat(MAX + 1).into();
        assert_eq!(outcome(name, &body).as_deref(), Some("schema"), "{name}");
    }
}
