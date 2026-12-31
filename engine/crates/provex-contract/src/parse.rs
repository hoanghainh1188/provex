//! The only way into the contract types: schema, then types, then invariants (ADR-C02 D2).

use crate::generated::{Envelope, RunContract, RunEvent};
use crate::invariants::{Invariant, check_invariants};
use jsonschema::{Registry, Resource, Validator};
use serde::de::DeserializeOwned;
use serde_json::{Value, json};
use std::fmt;
use std::sync::LazyLock;

const BASE: &str = "https://provex.dev/schema/";
pub(crate) const ENGINE_API: &str =
    include_str!("../../../../contracts/schema/engine-api.v1.schema.json");

/// Why a document was refused. It never holds content of the document, so it is safe to log.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum ParseError {
    /// Not JSON.
    Json {
        /// Line of the first error, from 1.
        line: usize,
        /// Column of the first error.
        column: usize,
    },
    /// A body of the Engine API that is larger than its schema allows. It was not read.
    Size {
        /// The most bytes that body may have.
        max_bytes: usize,
    },
    /// JSON of the wrong shape. Holds the first error only.
    Schema {
        /// JSON Pointer to the refused value; the fields on it are names from the schema.
        path: String,
        /// The schema keyword that refused it, e.g. `pattern`.
        keyword: String,
    },
    /// The schema accepts the document but the generated types do not, e.g. an integer that is
    /// written as `6.0`. The canonical JSON of the control plane never looks like that.
    Types,
    /// A document that breaks a rule the schema cannot express.
    Invariant(Invariant),
}

impl fmt::Display for ParseError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Json { line, column } => write!(f, "not JSON at line {line}, column {column}"),
            Self::Size { max_bytes } => write!(f, "larger than {max_bytes} bytes"),
            Self::Schema { path, keyword } => write!(f, "schema: {keyword} at '{path}'"),
            Self::Types => f.write_str("the document does not fit the generated types"),
            Self::Invariant(invariant) => write!(f, "invariant {} is broken", invariant.code()),
        }
    }
}

impl std::error::Error for ParseError {}

/// Parses a Run Contract and checks the schema and I1 to I12.
///
/// It does not check a signature, nor whether the contract is valid now.
pub fn parse_contract(json: &[u8]) -> Result<RunContract, ParseError> {
    let (contract, value): (RunContract, _) = parse(&CONTRACT, json)?;
    check_invariants(&contract, components(&value)).map_err(ParseError::Invariant)?;
    Ok(contract)
}

/// Parses a contract with its signature. It checks what [`parse_contract`] checks; the caller
/// still has to verify the signature.
pub fn parse_envelope(json: &[u8]) -> Result<Envelope, ParseError> {
    let (envelope, value): (Envelope, _) = parse(&ENVELOPE, json)?;
    check_invariants(&envelope.contract, components(&value["contract"]))
        .map_err(ParseError::Invariant)?;
    Ok(envelope)
}

/// Parses a Run Event and checks the schema.
pub fn parse_event(json: &[u8]) -> Result<RunEvent, ParseError> {
    parse(&EVENT, json).map(|(event, _)| event)
}

/// The original JSON that the fingerprint of a contract covers.
fn components(contract: &Value) -> &Value {
    &contract["agent"]["fingerprint_components"]
}

/// Returns the typed document and the JSON it was read from.
pub(crate) fn parse<T: DeserializeOwned>(
    validator: &Validator,
    json: &[u8],
) -> Result<(T, Value), ParseError> {
    let value: Value = serde_json::from_slice(json).map_err(|e| ParseError::Json {
        line: e.line(),
        column: e.column(),
    })?;
    validator.validate(&value).map_err(|e| ParseError::Schema {
        path: e.instance_path().to_string(),
        keyword: last_segment(&e.schema_path().to_string()),
    })?;
    let document = T::deserialize(&value).map_err(|_| ParseError::Types)?;
    Ok((document, value))
}

fn last_segment(pointer: &str) -> String {
    pointer.rsplit('/').next().unwrap_or_default().to_owned()
}

static CONTRACT: LazyLock<Validator> = LazyLock::new(|| validator("run-contract.v6.schema.json"));
static ENVELOPE: LazyLock<Validator> =
    LazyLock::new(|| validator("run-contract.v6.schema.json#/$defs/envelope"));
static EVENT: LazyLock<Validator> = LazyLock::new(|| validator("run-event.v1.schema.json"));

/// Panics only when an embedded schema is broken, which every test of this crate would show.
pub(crate) fn validator(target: &str) -> Validator {
    let schemas = [
        include_str!("../../../../contracts/schema/common.schema.json"),
        include_str!("../../../../contracts/schema/run-contract.v6.schema.json"),
        include_str!("../../../../contracts/schema/run-event.v1.schema.json"),
        ENGINE_API,
    ];
    let registry = schemas
        .into_iter()
        .fold(Registry::new(), |registry, text| {
            let schema: Value = serde_json::from_str(text).expect("embedded schema is JSON");
            let id = schema["$id"].as_str().expect("$id").to_owned();
            registry
                .add(id, Resource::from_contents(schema))
                .expect("embedded schema has a valid $id")
        })
        .prepare()
        .expect("embedded schemas resolve");
    let root = json!({
        "$schema": "https://json-schema.org/draft/2020-12/schema",
        "$ref": format!("{BASE}{target}"),
    });
    jsonschema::options()
        .with_registry(&registry)
        .build(&root)
        .expect("embedded schemas compile")
}
