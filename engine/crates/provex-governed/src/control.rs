//! How the engine of a governed run stops (ADR-C05 D7 and D8).

use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use aegis_ledger::{
    FailCause, JobCounts, JobEnd, JobEvent, JobObserver, JobTotals, ObserverError, StopCause,
};
use provex_contract::{Count, PollResponseState, Progress, RunEvent, StopRequestReason};
use tokio::sync::Notify;
use tokio::time::{Instant, sleep_until, timeout};
use tokio_util::sync::CancellationToken;

use crate::{EventsError, RunEvents};

/// Without a `poll` for this long the runner is lost.
const SILENCE: Duration = Duration::from_secs(120);
/// How long a job may take to end once the runner is lost: nobody else would kill the engine. Above
/// the time the job gives its own cleanup.
const LOST_GRACE: Duration = Duration::from_secs(30);

/// The one place where `stop`, the limits of the contract and the loss of the runner meet. It
/// serves the Engine API, and is the [`JobObserver`] of the job it runs. Make it when `start` is
/// received: the runner's silence counts from there.
#[derive(Debug)]
pub struct RunControl {
    events: Arc<RunEvents>,
    cancel: CancellationToken,
    runner: Mutex<Runner>,
    /// The runner confirmed an event or took the result.
    changed: Notify,
}

/// What the engine knows of the runner, and has told it.
#[derive(Debug)]
struct Runner {
    last_poll: Instant,
    confirmed: u64,
    result_taken: bool,
    /// It stays lost, also when it polls again.
    lost: bool,
    time_is_up: bool,
    finished: bool,
    progress: Progress,
}

/// What the answer to `poll` says of the run.
#[derive(Debug)]
pub struct Polled {
    pub state: PollResponseState,
    pub events: Vec<RunEvent>,
    pub progress: Progress,
}

/// Why the engine may exit.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Release {
    /// The runner has every event and the result.
    Done,
    /// The runner is gone; what it does not have stays in the queue.
    RunnerLost,
}

impl RunControl {
    pub fn new(events: Arc<RunEvents>) -> Self {
        Self {
            events,
            cancel: CancellationToken::new(),
            runner: Mutex::new(Runner {
                last_poll: Instant::now(),
                confirmed: 0,
                result_taken: false,
                lost: false,
                time_is_up: false,
                finished: false,
                progress: Progress {
                    gate_steps: Count(0),
                    model_calls: Count(0),
                    tool_calls: Count(0),
                },
            }),
            changed: Notify::new(),
        }
    }

    pub fn events(&self) -> &RunEvents {
        &self.events
    }

    /// Cancels the job: give it to the job that [`Self::run`] runs.
    pub fn token(&self) -> &CancellationToken {
        &self.cancel
    }

    /// Stops the job. The first reason is the one its last event gives; a limit of the contract the
    /// job already ran into comes before it.
    pub fn stop(&self, reason: StopRequestReason) {
        self.events.stopped_for(reason);
        self.cancel.cancel();
    }

    /// The runner has stored the events up to `last_seq` and asks for the next ones.
    pub fn poll(&self, last_seq: u64) -> Result<Polled, EventsError> {
        let events = self.events.after(last_seq)?;
        let mut runner = self.runner();
        runner.last_poll = Instant::now();
        runner.confirmed = runner.confirmed.max(last_seq);
        let state = if runner.finished {
            PollResponseState::Finished
        } else if runner.time_is_up || self.cancel.is_cancelled() {
            PollResponseState::Stopping
        } else {
            PollResponseState::Running
        };
        let progress = runner.progress;
        drop(runner);
        self.changed.notify_waiters();
        Ok(Polled {
            state,
            events,
            progress,
        })
    }

    /// The result of the run was sent to the runner.
    pub fn result_taken(&self) {
        self.runner().result_taken = true;
        self.changed.notify_waiters();
    }

    /// Runs the job, and stops it when the runner is lost. `None`: it did not end then, and was
    /// dropped. The last event of the run is written in any case.
    pub async fn run<T>(&self, job: impl Future<Output = T>) -> Result<Option<T>, EventsError> {
        let ended = {
            let mut job = Box::pin(job);
            tokio::select! {
                biased;
                ended = &mut job => Some(ended),
                () = self.silence() => {
                    self.runner().lost = true;
                    self.stop(StopRequestReason::Kill);
                    timeout(LOST_GRACE, job).await.ok()
                }
            }
        };
        self.end_events().await?;
        Ok(ended)
    }

    /// Call it once the result can be fetched: from here on the run is `finished`. Returns when the
    /// engine may close its API and exit.
    pub async fn hand_over(&self) -> Result<Release, EventsError> {
        self.runner().finished = true;
        loop {
            // Before the check, so that no change after it is missed.
            let changed = self.changed.notified();
            let last = self.events.last_seq()?;
            {
                let runner = self.runner();
                if runner.lost {
                    return Ok(Release::RunnerLost);
                }
                if runner.result_taken && runner.confirmed >= last {
                    return Ok(Release::Done);
                }
            }
            tokio::select! {
                () = changed => {}
                () = self.silence() => return Ok(Release::RunnerLost),
            }
        }
    }

    /// Returns once the runner did not poll for [`SILENCE`].
    async fn silence(&self) {
        loop {
            let end = self.runner().last_poll + SILENCE;
            if Instant::now() >= end {
                return;
            }
            sleep_until(end).await;
        }
    }

    /// Writes the last event for a job that ended, or was dropped, without it.
    async fn end_events(&self) -> Result<(), EventsError> {
        if self.events.is_over()? {
            return Ok(());
        }
        // The time is up only for a job nobody stopped before.
        let end = if self.runner().time_is_up {
            JobEnd::Stopped(StopCause::Duration)
        } else if self.cancel.is_cancelled() {
            JobEnd::Stopped(StopCause::Cancelled)
        } else {
            JobEnd::Failed(FailCause::Engine)
        };
        let events = Arc::clone(&self.events);
        let written = tokio::task::spawn_blocking(move || {
            let totals = JobTotals::default();
            events.tell(&JobEvent::Ended { end, totals })
        });
        match written.await.map_err(|_| EventsError::Broken)? {
            // The dropped job was writing it at the same time.
            Err(EventsError::OutOfOrder) if self.events.is_over()? => Ok(()),
            written => written,
        }
    }

    fn runner(&self) -> MutexGuard<'_, Runner> {
        // Plain values, each written whole.
        self.runner.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

impl JobObserver for RunControl {
    fn observe(&self, event: &JobEvent) -> Result<(), ObserverError> {
        self.events.observe(event)
    }

    fn time_is_up(&self) {
        self.runner().time_is_up = true;
    }

    fn counted(&self, new: JobCounts) {
        let progress = &mut self.runner().progress;
        progress.gate_steps.0 += i64::from(new.gate_steps);
        progress.model_calls.0 += i64::from(new.model_calls);
        progress.tool_calls.0 += i64::from(new.tool_calls);
    }
}
