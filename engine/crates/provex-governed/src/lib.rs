//! The way a job enters the engine in `governed` mode (ADR-C04): a Run Contract in a signed
//! envelope, checked before anything else happens.

mod envelope;
mod gateway;
mod keys;
mod limits;

use aegis_router::JobLimits;
pub use gateway::{GatewayError, model_gateway, tier_models};
pub use keys::{KeysError, VerifyingKeys};
/// Why a contract is refused: the codes of the `contract_rejected` Run Event.
pub use provex_contract::ContractRejectedPayloadReason as RejectReason;
use provex_contract::{
    AgentAdapter, Invariant, ParseError, RUN_CONTRACT_SCHEMA_VERSION, RunContract, epoch_millis,
    parse_contract,
};
use serde::Deserialize;

/// A larger envelope is refused without reading it.
pub const MAX_ENVELOPE_BYTES: usize = 1024 * 1024;

/// A contract that passed every check of [`accept`], which alone makes one.
#[derive(Clone, Debug)]
pub struct AcceptedContract {
    contract: RunContract,
    limits: JobLimits,
}

impl AcceptedContract {
    pub fn contract(&self) -> &RunContract {
        &self.contract
    }

    pub fn limits(&self) -> JobLimits {
        self.limits
    }
}

/// Checks a contract envelope and reads the contract from it, stopping at the first failure
/// (ADR-C04 D4). `now_ms` is the time in milliseconds since the Unix epoch.
///
/// The signature is checked over the bytes of the file as they are, and the contract is read from
/// those same bytes only after that. So the envelope must be written as canonical JSON.
pub fn accept(
    envelope: &[u8],
    keys: &VerifyingKeys,
    now_ms: i64,
) -> Result<AcceptedContract, RejectReason> {
    let signed = envelope::signed_contract(envelope, keys)?;
    let contract = read_contract(signed)?;
    if contract.agent.adapter != AgentAdapter::ProvexEngine {
        return Err(RejectReason::Mismatch);
    }
    // I12 already refused a time that is no real instant.
    let instant = |t| epoch_millis(t).ok_or(RejectReason::Malformed);
    if now_ms < instant(&contract.issued_at)? {
        return Err(RejectReason::NotYetValid);
    }
    if now_ms >= instant(&contract.expires_at)? {
        return Err(RejectReason::Expired);
    }
    let limits = limits::of(&contract)?;
    Ok(AcceptedContract { contract, limits })
}

/// The only field read before the schema, which allows one version alone.
#[derive(Deserialize)]
struct Version {
    schema_version: u64,
}

fn read_contract(signed: &[u8]) -> Result<RunContract, RejectReason> {
    if let Ok(Version { schema_version }) = serde_json::from_slice(signed)
        && schema_version != RUN_CONTRACT_SCHEMA_VERSION
    {
        return Err(RejectReason::SchemaUnsupported);
    }
    parse_contract(signed).map_err(|error| match error {
        ParseError::Invariant(Invariant::I3) => RejectReason::FingerprintMismatch,
        ParseError::Json { .. }
        | ParseError::Size { .. }
        | ParseError::Schema { .. }
        | ParseError::Types
        | ParseError::Invariant(_) => RejectReason::Malformed,
    })
}
