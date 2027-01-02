//! The Run Events of a governed run: what the engine says, and when (ADR-C05 D6).

use std::num::NonZeroU64;
use std::path::Path;
use std::sync::{Mutex, MutexGuard, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

use aegis_ledger::{
    FailCause, GateStep, GateStepResult, JobEnd, JobEvent, JobObserver, JobTotals, ObserverError,
    StopCause,
};
use provex_contract::{
    AgentFailedPayload, AgentFinishedPayload, AgentStoppedPayload, AgentStoppedPayloadMethod,
    AgentStoppedPayloadReason, ContractAcceptedPayload, ContractRejectedPayload, Count,
    EngineStartedPayload, EventSource, GateStepFinishedPayload, GateStepFinishedPayloadResult,
    LoopDetectedPayload, PositiveInt, RUN_EVENT_SCHEMA_VERSION, RunEvent, Sha256, StartRequest,
    StopRequestReason, Timestamp, Usd, Uuid, parse_event, timestamp_at,
};
use serde::Serialize;

use crate::event_queue::EventQueue;
use crate::{AcceptedContract, RejectReason};

/// The most events one answer to `poll` holds: `maxItems` of `poll_response.events`.
const MAX_POLL_EVENTS: usize = 100;
/// The largest `count` of the contracts.
const MAX_COUNT: u64 = (1 << 53) - 1;

/// Whose events these are. They come from `start`, never from a contract that was not accepted.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RunIds {
    pub run_id: Uuid,
    pub tenant_id: Uuid,
    pub correlation_id: Uuid,
}

impl From<&StartRequest> for RunIds {
    fn from(start: &StartRequest) -> Self {
        Self {
            run_id: start.run_id.clone(),
            tenant_id: start.tenant_id.clone(),
            correlation_id: start.correlation_id.clone(),
        }
    }
}

/// Why the engine cannot go on with its events. Never quotes one.
#[derive(Debug, thiserror::Error)]
pub enum EventsError {
    #[error("the event queue: {0}")]
    Io(#[from] std::io::Error),
    /// A line that is no event of this run, or not the next one.
    #[error("line {line} of the event queue is not the next event of this run")]
    Corrupt { line: u64 },
    #[error("an earlier write to the event queue failed")]
    Broken,
    #[error("the event does not pass the schema")]
    Invalid,
    #[error("no event has the seq {0} yet")]
    UnknownSeq(u64),
    /// An event the run is not ready for, or is past.
    #[error("the run cannot have this event now")]
    OutOfOrder,
    #[error("the queue holds the events of another contract")]
    OtherContract,
}

/// The queue of a run, and what it already holds. It is the [`JobObserver`] of the run's job.
#[derive(Debug)]
pub struct RunEvents {
    ids: RunIds,
    /// Why the job was cancelled.
    stop: OnceLock<AgentStoppedPayloadReason>,
    inner: Mutex<Inner>,
}

#[derive(Debug)]
struct Inner {
    queue: EventQueue,
    so_far: SoFar,
    /// Set by [`RunEvents::accepted`]; what `engine_started` says.
    engine_started: Option<EngineStartedPayload>,
}

/// What the events in the queue say about the run.
#[derive(Debug, Default)]
struct SoFar {
    accepted: Option<Sha256>,
    started: bool,
    gate_runs: u64,
    over: bool,
}

impl SoFar {
    fn and(self, event: &RunEvent) -> Self {
        match event {
            RunEvent::ContractAccepted { payload, .. } => Self {
                accepted: Some(payload.contract_sha256.clone()),
                ..self
            },
            RunEvent::EngineStarted { .. } => Self {
                started: true,
                ..self
            },
            RunEvent::GateStepFinished { payload, .. } => Self {
                gate_runs: self.gate_runs.max(payload.attempt.get()),
                ..self
            },
            RunEvent::ContractRejected { .. }
            | RunEvent::AgentFinished { .. }
            | RunEvent::AgentStopped { .. }
            | RunEvent::AgentFailed { .. } => Self { over: true, ..self },
            _ => self,
        }
    }
}

impl RunEvents {
    /// Opens the queue at `path`, or starts it. After a crash the events go on from the last one.
    pub fn open(path: &Path, ids: RunIds) -> Result<Self, EventsError> {
        let queue = EventQueue::open(path, &ids)?;
        let so_far = queue.events().iter().fold(SoFar::default(), SoFar::and);
        Ok(Self {
            ids,
            stop: OnceLock::new(),
            inner: Mutex::new(Inner {
                queue,
                so_far,
                engine_started: None,
            }),
        })
    }

    /// The engine takes the run. After a crash it is the same contract, and no new event.
    pub fn accepted(&self, contract: &AcceptedContract) -> Result<(), EventsError> {
        let mut inner = self.lock()?;
        match &inner.so_far.accepted {
            Some(known) if known == contract.sha256() => {}
            Some(_) => return Err(EventsError::OtherContract),
            None if inner.so_far.over => return Err(EventsError::OutOfOrder),
            None => inner.add(
                &self.ids,
                vec![Said::ContractAccepted(ContractAcceptedPayload {
                    contract_sha256: contract.sha256().clone(),
                    key_version: contract.key_version(),
                })],
            )?,
        }
        inner.engine_started = Some(engine_started(contract)?);
        Ok(())
    }

    /// The engine refuses the run: its only event.
    pub fn rejected(&self, reason: RejectReason) -> Result<(), EventsError> {
        let mut inner = self.lock()?;
        if inner.queue.events().is_empty() {
            let payload = ContractRejectedPayload { reason };
            inner.add(&self.ids, vec![Said::ContractRejected(payload)])
        } else {
            Err(EventsError::OutOfOrder)
        }
    }

    /// The events after `last_seq`, the last one the runner has stored: at most as many as one
    /// answer to `poll` holds. An event comes again until the runner confirms it.
    pub fn after(&self, last_seq: u64) -> Result<Vec<RunEvent>, EventsError> {
        let inner = self.lock()?;
        let rest = usize::try_from(last_seq)
            .ok()
            .and_then(|from| inner.queue.events().get(from..))
            .ok_or(EventsError::UnknownSeq(last_seq))?;
        Ok(rest.iter().take(MAX_POLL_EVENTS).cloned().collect())
    }

    /// The `seq` of the last event, 0 for none.
    pub fn last_seq(&self) -> Result<u64, EventsError> {
        Ok(self.lock()?.queue.events().len() as u64)
    }

    /// The last event so far.
    pub fn last(&self) -> Result<Option<RunEvent>, EventsError> {
        Ok(self.lock()?.queue.events().last().cloned())
    }

    /// Whether the last event of the engine is written: the job must not run (again).
    pub fn is_over(&self) -> Result<bool, EventsError> {
        Ok(self.lock()?.so_far.over)
    }

    /// What the last event says of a cancelled job. The first reason stays; without one it is
    /// `kill`.
    pub(crate) fn stopped_for(&self, reason: StopRequestReason) {
        let _ = self.stop.set(match reason {
            StopRequestReason::Kill => AgentStoppedPayloadReason::Kill,
            StopRequestReason::Budget => AgentStoppedPayloadReason::Budget,
            StopRequestReason::Duration => AgentStoppedPayloadReason::Duration,
            StopRequestReason::Iterations => AgentStoppedPayloadReason::Iterations,
            StopRequestReason::Loop => AgentStoppedPayloadReason::Loop,
            StopRequestReason::InterceptorDenied => AgentStoppedPayloadReason::InterceptorDenied,
        });
    }

    /// [`JobObserver::observe`], with the error as it is.
    pub(crate) fn tell(&self, event: &JobEvent) -> Result<(), EventsError> {
        let mut inner = self.lock()?;
        let said = inner.said(event, self.cancelled())?;
        inner.add(&self.ids, said)
    }

    /// The last event of a job that did not tell its end: what it spent is not known, so the event
    /// has no total (ADR-C09 D2).
    pub(crate) fn ended_unseen(&self, end: JobEnd) -> Result<(), EventsError> {
        let mut inner = self.lock()?;
        inner.may_speak()?;
        let said = ending(end, None, self.cancelled())?;
        inner.add(&self.ids, said)
    }

    /// Why the job was cancelled, if it was.
    fn cancelled(&self) -> AgentStoppedPayloadReason {
        let reason = self.stop.get().copied();
        reason.unwrap_or(AgentStoppedPayloadReason::Kill)
    }

    fn lock(&self) -> Result<MutexGuard<'_, Inner>, EventsError> {
        self.inner.lock().map_err(|_| EventsError::Broken)
    }
}

impl JobObserver for RunEvents {
    fn observe(&self, event: &JobEvent) -> Result<(), ObserverError> {
        self.tell(event)
            .map_err(|error| ObserverError(error.to_string()))
    }
}

impl Inner {
    /// Only between the accepted contract and the last event.
    fn may_speak(&self) -> Result<(), EventsError> {
        if self.so_far.over || self.so_far.accepted.is_none() {
            return Err(EventsError::OutOfOrder);
        }
        Ok(())
    }

    /// The Run Events of `event`, none when the queue has it already. `cancelled`: why the job was
    /// cancelled, if it was.
    fn said(
        &self,
        event: &JobEvent,
        cancelled: AgentStoppedPayloadReason,
    ) -> Result<Vec<Said>, EventsError> {
        self.may_speak()?;
        match event {
            JobEvent::Started if self.so_far.started => Ok(vec![]),
            JobEvent::Started => {
                let payload = self.engine_started.clone().ok_or(EventsError::OutOfOrder)?;
                Ok(vec![Said::EngineStarted(payload)])
            }
            JobEvent::GateRan(_) if !self.so_far.started => Err(EventsError::OutOfOrder),
            JobEvent::GateRan(steps) => {
                let attempt = positive(self.so_far.gate_runs + 1)?;
                steps.iter().map(|step| gate_step(step, attempt)).collect()
            }
            JobEvent::Ended { end, totals } => ending(*end, Some(totals), cancelled),
        }
    }

    fn add(&mut self, ids: &RunIds, said: Vec<Said>) -> Result<(), EventsError> {
        if said.is_empty() {
            return Ok(());
        }
        let last = self.queue.events().len() as u64;
        let events = (last + 1..)
            .zip(&said)
            .map(|(seq, said)| new_event(ids, seq, said))
            .collect::<Result<Vec<_>, _>>()?;
        self.queue.append(events.clone())?;
        self.so_far = events
            .iter()
            .fold(std::mem::take(&mut self.so_far), SoFar::and);
        Ok(())
    }
}

/// The type and the payload of an event the engine writes.
#[derive(Serialize)]
#[serde(tag = "type", content = "payload", rename_all = "snake_case")]
enum Said {
    ContractAccepted(ContractAcceptedPayload),
    ContractRejected(ContractRejectedPayload),
    EngineStarted(EngineStartedPayload),
    GateStepFinished(GateStepFinishedPayload),
    LoopDetected(LoopDetectedPayload),
    AgentFinished(AgentFinishedPayload),
    AgentStopped(AgentStoppedPayload),
    AgentFailed(AgentFailedPayload),
}

#[derive(Serialize)]
struct NewEvent<'a> {
    event_schema: u64,
    event_id: Uuid,
    run_id: &'a Uuid,
    tenant_id: &'a Uuid,
    correlation_id: &'a Uuid,
    seq: u64,
    source: EventSource,
    occurred_at: Timestamp,
    #[serde(flatten)]
    said: &'a Said,
}

/// Builds an event and reads it back with the parser of the contract, so none leaves without it.
fn new_event(ids: &RunIds, seq: u64, said: &Said) -> Result<RunEvent, EventsError> {
    let event = NewEvent {
        event_schema: RUN_EVENT_SCHEMA_VERSION,
        event_id: random_uuid()?,
        run_id: &ids.run_id,
        tenant_id: &ids.tenant_id,
        correlation_id: &ids.correlation_id,
        seq,
        source: EventSource::Engine,
        occurred_at: now()?,
        said,
    };
    let text = serde_json::to_vec(&event).map_err(|_| EventsError::Invalid)?;
    parse_event(&text).map_err(|_| EventsError::Invalid)
}

/// A UUID version 4.
fn random_uuid() -> Result<Uuid, EventsError> {
    let mut bytes = [0u8; 16];
    aws_lc_rs::rand::fill(&mut bytes).map_err(|_| EventsError::Invalid)?;
    let mut bits = u128::from_be_bytes(bytes);
    bits = bits & !(0xf << 76) | (0x4 << 76);
    bits = bits & !(0x3 << 62) | (0x2 << 62);
    let hex = format!("{bits:032x}");
    let parts = [
        &hex[..8],
        &hex[8..12],
        &hex[12..16],
        &hex[16..20],
        &hex[20..],
    ];
    parts.join("-").parse().map_err(|_| EventsError::Invalid)
}

fn now() -> Result<Timestamp, EventsError> {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .ok()
        .and_then(|d| i64::try_from(d.as_millis()).ok())
        .and_then(timestamp_at)
        .ok_or(EventsError::Invalid)
}

fn engine_started(accepted: &AcceptedContract) -> Result<EngineStartedPayload, EventsError> {
    let contract = accepted.contract();
    Ok(EngineStartedPayload {
        agent_fingerprint: contract.agent.fingerprint.clone(),
        engine_version: env!("CARGO_PKG_VERSION")
            .parse()
            .map_err(|_| EventsError::Invalid)?,
        max_duration_min: contract.max_duration_min,
        max_iterations: contract.max_iterations,
    })
}

fn gate_step(step: &GateStep, attempt: PositiveInt) -> Result<Said, EventsError> {
    Ok(Said::GateStepFinished(GateStepFinishedPayload {
        attempt,
        duration_ms: count(u64::try_from(step.duration.as_millis()).unwrap_or(u64::MAX)),
        result: match step.result {
            GateStepResult::Pass => GateStepFinishedPayloadResult::Pass,
            GateStepResult::Fail => GateStepFinishedPayloadResult::Fail,
            GateStepResult::NotRun => GateStepFinishedPayloadResult::NotRun,
        },
        step: step.code.parse().map_err(|_| EventsError::Invalid)?,
    }))
}

fn ending(
    end: JobEnd,
    totals: Option<&JobTotals>,
    cancelled: AgentStoppedPayloadReason,
) -> Result<Vec<Said>, EventsError> {
    let cost_usd = totals.map(|totals| usd(totals.cost_usd)).transpose()?;
    let stopped = |reason| {
        Said::AgentStopped(AgentStoppedPayload {
            cost_usd: cost_usd.clone(),
            method: AgentStoppedPayloadMethod::Graceful,
            reason,
        })
    };
    match end {
        JobEnd::Finished => {
            let totals = totals.ok_or(EventsError::Invalid)?;
            Ok(vec![Said::AgentFinished(AgentFinishedPayload {
                changed_files: count(totals.changed_files),
                cost_usd: usd(totals.cost_usd)?,
                input_tokens: count(totals.input_tokens),
                iterations: count(totals.iterations.into()),
                output_tokens: count(totals.output_tokens),
            })])
        }
        JobEnd::Stopped(StopCause::Loop { times, limit }) => Ok(vec![
            Said::LoopDetected(LoopDetectedPayload {
                identical_calls: count(times.into()),
                idle_minutes: count(0),
                threshold: positive(limit.into())?,
            }),
            stopped(AgentStoppedPayloadReason::Loop),
        ]),
        JobEnd::Stopped(StopCause::Cancelled) => Ok(vec![stopped(cancelled)]),
        JobEnd::Stopped(StopCause::Budget) => Ok(vec![stopped(AgentStoppedPayloadReason::Budget)]),
        JobEnd::Stopped(StopCause::Duration) => {
            Ok(vec![stopped(AgentStoppedPayloadReason::Duration)])
        }
        JobEnd::Stopped(StopCause::Iterations) => {
            Ok(vec![stopped(AgentStoppedPayloadReason::Iterations)])
        }
        JobEnd::Failed(cause) => Ok(vec![Said::AgentFailed(AgentFailedPayload {
            cost_usd,
            reason: failure_code(cause)
                .parse()
                .map_err(|_| EventsError::Invalid)?,
        })]),
    }
}

/// The codes of ADR-C05 D6.
fn failure_code(cause: FailCause) -> &'static str {
    match cause {
        FailCause::GaveUp => "agent_gave_up",
        FailCause::NoUsableAnswer => "no_usable_answer",
        FailCause::GateFailed => "gate_failed",
        FailCause::ModelGateway => "model_gateway_failed",
        FailCause::Engine => "engine_error",
    }
}

/// A number past what the contracts can hold is written as the largest one.
fn count(n: u64) -> Count {
    Count(i64::try_from(n.min(MAX_COUNT)).unwrap_or(i64::MAX))
}

fn positive(n: u64) -> Result<PositiveInt, EventsError> {
    NonZeroU64::new(n)
        .map(PositiveInt)
        .ok_or(EventsError::Invalid)
}

/// `cost` with at most 6 decimals, rounded up. It works on the shortest decimal text of the float:
/// a product such as `0.07 * 1e6` is a hair above 70000, and would round up to one more.
fn usd(cost: f64) -> Result<Usd, EventsError> {
    if !cost.is_finite() || cost < 0.0 {
        return Err(EventsError::Invalid);
    }
    let text = cost.abs().to_string();
    let (whole, decimals) = text.split_once('.').unwrap_or((&text, ""));
    let (kept, dropped) = decimals.split_at(decimals.len().min(6));
    let micros: u128 = format!("{whole}{kept:0<6}")
        .parse()
        .map_err(|_| EventsError::Invalid)?;
    let micros = micros + u128::from(dropped.bytes().any(|digit| digit != b'0'));
    let text = format!("{}.{:06}", micros / 1_000_000, micros % 1_000_000);
    text.trim_end_matches('0')
        .trim_end_matches('.')
        .parse()
        .map_err(|_| EventsError::Invalid)
}
