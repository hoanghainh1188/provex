//! The way a job enters the engine in `governed` mode (ADR-C04): a Run Contract in a signed
//! envelope, checked before anything else happens.

mod control;
mod enforce;
mod envelope;
mod event_queue;
mod events;
mod gateway;
mod keys;
mod limits;
mod runner_steps;
mod server;
mod step_images;
mod step_socket;
mod steps;
mod trees;

use aegis_router::JobLimits;
use aws_lc_rs::digest::{SHA256, digest};
pub use control::{Polled, Release, RunControl};
pub use enforce::{Enforced, enforce};
pub use events::{EventsError, RunEvents, RunIds};
pub use gateway::{GatewayError, TierModels, model_gateway, tier_models};
pub use keys::{KeysError, VerifyingKeys};
/// Why a contract is refused: the codes of the `contract_rejected` Run Event.
pub use provex_contract::ContractRejectedPayloadReason as RejectReason;
use provex_contract::{
    AgentAdapter, Invariant, ParseError, PositiveInt, RUN_CONTRACT_SCHEMA_VERSION, RunContract,
    Sha256, StartRequest, epoch_millis, parse_contract,
};
pub use runner_steps::{RunnerSteps, StepImage};
use serde::Deserialize;
pub use server::{Job, ServeConfig, ServeError, Served, SessionKey, serve};
pub use step_images::{StepImages, StepImagesError};
pub use step_socket::StepSocket;
pub use steps::{Steps, UnknownStep};

/// The variable with the key of the Engine API. No process the engine starts may have it.
pub const SESSION_KEY_ENV: &str = "SESSION_API_KEY";

/// A larger envelope is refused without reading it.
pub const MAX_ENVELOPE_BYTES: usize = 1024 * 1024;

/// A contract that passed every check of [`accept`], which alone makes one.
#[derive(Clone, Debug)]
pub struct AcceptedContract {
    contract: RunContract,
    limits: JobLimits,
    sha256: Sha256,
    key_version: PositiveInt,
}

impl AcceptedContract {
    pub fn contract(&self) -> &RunContract {
        &self.contract
    }

    pub fn limits(&self) -> JobLimits {
        self.limits
    }

    /// The hash of the signed bytes, which the control plane keeps as `contract_sha256`.
    pub fn sha256(&self) -> &Sha256 {
        &self.sha256
    }

    /// The version of the key that signed it.
    pub fn key_version(&self) -> PositiveInt {
        self.key_version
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
    let contract = read_contract(signed.contract)?;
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
    Ok(AcceptedContract {
        contract,
        limits,
        sha256: sha256(signed.contract).ok_or(RejectReason::Malformed)?,
        key_version: PositiveInt(signed.key_version.into()),
    })
}

/// [`accept`] for the input of a run (ADR-C05 D4): the envelope and the keys are those of `start`,
/// the contract must be of the run `start` names, and allow the model gateway `start` gives (D9).
pub fn accept_start(start: &StartRequest, now_ms: i64) -> Result<AcceptedContract, RejectReason> {
    let keys = VerifyingKeys::of_start(&start.public_keys).ok_or(RejectReason::BadSignature)?;
    let accepted = accept(start.envelope.as_bytes(), &keys, now_ms)?;
    let contract = accepted.contract();
    let of_this_run = contract.run_id == start.run_id
        && contract.tenant_id == start.tenant_id
        && contract.correlation_id == start.correlation_id;
    if !of_this_run {
        return Err(RejectReason::Mismatch);
    }
    if !gateway::is_allowed(contract, start.model_gateway.as_str()) {
        return Err(RejectReason::EgressNotEnforceable);
    }
    Ok(accepted)
}

/// The only field read before the schema, which allows one version alone.
#[derive(Deserialize)]
struct Version {
    schema_version: u64,
}

fn sha256(bytes: &[u8]) -> Option<Sha256> {
    let hash = digest(&SHA256, bytes);
    let hex: String = hash.as_ref().iter().map(|b| format!("{b:02x}")).collect();
    hex.parse().ok()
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
