//! The bodies of the Engine API between the runner and the engine (`contracts/README.md` section 7,
//! ADR-C05 D3): size, schema, types, then the rules A1 to A3.
//!
//! The bodies hold client data, and the start request also the virtual key of the run: never log
//! them, not with `{:?}` either. Only the key hides itself there.

use crate::generated::{
    PollRequest, PollResponse, PollResponseState, RunResult, StartRequest, StepRequest, StepResult,
    StopRequest,
};
use crate::invariants::{Invariant, ascending};
use crate::parse::{ENGINE_API, ParseError, parse, validator};
use jsonschema::Validator;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fmt;
use std::sync::LazyLock;

/// The run's key at LiteLLM. `{:?}` does not show it.
#[derive(Clone, Deserialize, Serialize)]
#[serde(transparent)]
pub struct VirtualKey(String);

impl VirtualKey {
    /// The key itself, for the request to LiteLLM.
    #[must_use]
    pub fn expose(&self) -> &str {
        &self.0
    }
}

impl fmt::Debug for VirtualKey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("VirtualKey(hidden)")
    }
}

/// A body of the Engine API.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum EngineApiBody {
    /// `POST /v1/start`.
    StartRequest,
    /// `POST /v1/poll`.
    PollRequest,
    /// The answer to a poll.
    PollResponse,
    /// `POST /v1/step-result`.
    StepResult,
    /// `POST /v1/stop`.
    StopRequest,
    /// The answer to `GET /v1/result`.
    RunResult,
}

struct Rules {
    validator: Validator,
    max_bytes: usize,
}

/// In the order of [`EngineApiBody`].
static RULES: LazyLock<[Rules; 6]> = LazyLock::new(|| {
    let schema: Value = serde_json::from_str(ENGINE_API).expect("embedded schema is JSON");
    EngineApiBody::ALL.map(|body| {
        let name = body.name();
        let max_bytes = schema["$defs"][name]["x-max-bytes"]
            .as_u64()
            .and_then(|n| usize::try_from(n).ok())
            .expect("every body has a size limit");
        Rules {
            validator: validator(&format!("engine-api.v1.schema.json#/$defs/{name}")),
            max_bytes,
        }
    })
});

impl EngineApiBody {
    /// Every body.
    pub const ALL: [Self; 6] = [
        Self::StartRequest,
        Self::PollRequest,
        Self::PollResponse,
        Self::StepResult,
        Self::StopRequest,
        Self::RunResult,
    ];

    /// The name in the schema, e.g. `start_request`.
    #[must_use]
    pub const fn name(self) -> &'static str {
        match self {
            Self::StartRequest => "start_request",
            Self::PollRequest => "poll_request",
            Self::PollResponse => "poll_response",
            Self::StepResult => "step_result",
            Self::StopRequest => "stop_request",
            Self::RunResult => "run_result",
        }
    }

    /// The largest body in bytes. A server stops reading a request there; the parse functions
    /// check it again.
    #[must_use]
    pub fn max_bytes(self) -> usize {
        self.rules().max_bytes
    }

    fn rules(self) -> &'static Rules {
        &RULES[self as usize]
    }

    /// Returns the typed body and the JSON it was read from.
    fn parse<T: DeserializeOwned>(self, json: &[u8]) -> Result<(T, Value), ParseError> {
        let rules = self.rules();
        if json.len() > rules.max_bytes {
            return Err(ParseError::Size {
                max_bytes: rules.max_bytes,
            });
        }
        parse(&rules.validator, json)
    }
}

/// Parses the input of a run and checks A2. The envelope is only text here: read it with
/// [`parse_envelope`](crate::parse_envelope) and check its signature.
pub fn parse_start_request(json: &[u8]) -> Result<StartRequest, ParseError> {
    let (start, _): (StartRequest, _) = EngineApiBody::StartRequest.parse(json)?;
    let versions = start.public_keys.iter().map(|k| k.version);
    require(ascending(versions), Invariant::A2)?;
    Ok(start)
}

/// Parses the question of the runner.
pub fn parse_poll_request(json: &[u8]) -> Result<PollRequest, ParseError> {
    EngineApiBody::PollRequest.parse(json).map(|(body, _)| body)
}

/// Parses the answer to a poll and checks A1 to A3.
pub fn parse_poll_response(json: &[u8]) -> Result<PollResponse, ParseError> {
    let (poll, value): (PollResponse, _) = EngineApiBody::PollResponse.parse(json)?;
    require(events_are_consecutive(&value["events"]), Invariant::A1)?;
    require(
        poll.step.as_ref().is_none_or(keyed_lists_are_sorted),
        Invariant::A2,
    )?;
    require(
        poll.step.is_none() || poll.state == PollResponseState::Running,
        Invariant::A3,
    )?;
    Ok(poll)
}

/// Parses the result of a step.
pub fn parse_step_result(json: &[u8]) -> Result<StepResult, ParseError> {
    EngineApiBody::StepResult.parse(json).map(|(body, _)| body)
}

/// Parses the order to stop.
pub fn parse_stop_request(json: &[u8]) -> Result<StopRequest, ParseError> {
    EngineApiBody::StopRequest.parse(json).map(|(body, _)| body)
}

/// Parses the result of the run.
pub fn parse_run_result(json: &[u8]) -> Result<RunResult, ParseError> {
    EngineApiBody::RunResult.parse(json).map(|(body, _)| body)
}

/// Reads the JSON, because `seq` is in every variant of the event type and not beside them.
fn events_are_consecutive(events: &Value) -> bool {
    let seqs: Vec<_> = events
        .as_array()
        .into_iter()
        .flatten()
        .map(|event| event["seq"].as_u64())
        .collect();
    seqs.windows(2)
        .all(|pair| matches!(pair, [Some(a), Some(b)] if a.checked_add(1) == Some(*b)))
}

fn keyed_lists_are_sorted(step: &StepRequest) -> bool {
    ascending(step.env.iter().map(|e| e.name.as_str()))
        && ascending(step.caches.iter().map(|c| c.as_str()))
}

fn require(holds: bool, invariant: Invariant) -> Result<(), ParseError> {
    if holds {
        Ok(())
    } else {
        Err(ParseError::Invariant(invariant))
    }
}
