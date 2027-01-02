//! What a job tells an observer while it runs (#117): the governed mode turns it into Run Events.
//! Codes, counts and times only, so that no text of the job can reach one.

use std::fmt;
use std::time::Duration;

/// A moment of a job.
#[derive(Debug, Clone, PartialEq)]
pub enum JobEvent {
    /// Before the first model call; again when the job goes on from its checkpoint.
    Started,
    /// The gate ran: its steps, in its order.
    GateRan(Vec<GateStep>),
    /// The job's last event, sent before the ledger closes it.
    Ended { end: JobEnd, totals: JobTotals },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct GateStep {
    /// The gate's own code of the step, such as `repro_test`.
    pub code: &'static str,
    pub result: GateStepResult,
    pub duration: Duration,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum GateStepResult {
    Pass,
    Fail,
    /// Skipped, whatever the cause.
    NotRun,
}

/// How a job ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum JobEnd {
    /// The gate passed the patch.
    Finished,
    Stopped(StopCause),
    Failed(FailCause),
}

/// What stopped a job that could have gone on.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StopCause {
    Cancelled,
    Budget,
    Duration,
    Iterations,
    /// The same tool call came `times` in a row, more than `limit`.
    Loop {
        times: u32,
        limit: u32,
    },
}

/// Why a job could not give a patch.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FailCause {
    /// The agent said that it cannot fix the issue.
    GaveUp,
    NoUsableAnswer,
    /// The gate still fails after the last attempt.
    GateFailed,
    ModelGateway,
    Engine,
}

/// The whole job's numbers, those before a crash included.
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct JobTotals {
    /// Core and Expert calls.
    pub iterations: u32,
    /// Files the patch that passed the gate changes.
    pub changed_files: u64,
    /// Cached input included.
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub cost_usd: f64,
}

/// An event could not be recorded: the job stops, as its evidence would have a hole.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
#[error("{0}")]
pub struct ObserverError(pub String);

/// What a job has just done, for whoever asks whether it still moves (ADR-C05 D7).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct JobCounts {
    /// Those of Light too.
    pub model_calls: u32,
    pub tool_calls: u32,
    pub gate_steps: u32,
}

/// Told of each [`JobEvent`], in order. A call may block on the disk: the job makes it off the
/// async runtime, and goes on only once it returned.
pub trait JobObserver: fmt::Debug + Send + Sync {
    fn observe(&self, event: &JobEvent) -> Result<(), ObserverError>;

    /// The job's time is up: it stops, and its end follows. Called on the async runtime, so it
    /// must not block.
    fn time_is_up(&self) {}

    /// The job did this since the last call. On the async runtime too.
    fn counted(&self, _new: JobCounts) {}
}
