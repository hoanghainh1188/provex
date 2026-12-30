//! Run Contract (schema 6) and Run Event (schema 1) for the engine.
//!
//! The source of truth is `contracts/schema/*.schema.json`. The types are generated from it
//! (`just gen-contracts`, ADR-C02) and describe the shape only: a value that deserializes is not
//! yet a valid document. Read documents with [`parse_contract`], [`parse_envelope`] and
//! [`parse_event`], which also check the schema and the invariants.

// The generator formats the file, and its style is not ours to lint.
#[allow(clippy::all)]
#[rustfmt::skip]
mod generated;
mod invariants;
mod parse;
mod timestamp;

pub use generated::*;
pub use invariants::Invariant;
pub use parse::{ParseError, parse_contract, parse_envelope, parse_event};
pub use timestamp::epoch_millis;

/// The Run Contract schema the engine accepts. The parser refuses any other value as
/// [`ParseError::Schema`]; telling `schema_unsupported` apart is left to the governed mode (#8).
pub const RUN_CONTRACT_SCHEMA_VERSION: u64 = 6;
/// The Run Event envelope schema the engine writes.
pub const RUN_EVENT_SCHEMA_VERSION: u64 = 1;
