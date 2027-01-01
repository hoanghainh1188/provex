//! The time limit of a Run Contract (ADR-C04 D5).

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use aegis_ledger::StopCause;
use tokio::task::JoinHandle;
use tokio_util::sync::CancellationToken;

/// Cancels a job when its time is up. A cancel works as a person's does: it
/// stops a running gate, and otherwise takes effect before the next model
/// call: the call in flight and the tool calls it asks for still end. A job
/// resumed from its checkpoint gets the whole time again. Both are to be
/// settled before the governed mode runs jobs (ADR-C04 D6).
pub(super) struct Deadline {
    cancel: CancellationToken,
    limit: Option<Duration>,
    expired: Arc<AtomicBool>,
    timer: Option<JoinHandle<()>>,
}

impl Deadline {
    /// Counts from now; without a `limit` only `outer` cancels the job.
    pub(super) fn start(outer: &CancellationToken, limit: Option<Duration>) -> Self {
        let cancel = outer.child_token();
        let expired = Arc::new(AtomicBool::new(false));
        let timer = limit.map(|limit| {
            let (cancel, expired) = (cancel.clone(), Arc::clone(&expired));
            tokio::spawn(async move {
                tokio::select! {
                    // A job a person already cancelled did not run out of time.
                    biased;
                    () = cancel.cancelled() => {}
                    () = tokio::time::sleep(limit) => {
                        expired.store(true, Ordering::SeqCst);
                        cancel.cancel();
                    }
                }
            })
        });
        Self {
            cancel,
            limit,
            expired,
            timer,
        }
    }

    /// The job's token: `outer` or the time limit cancels it.
    pub(super) fn token(&self) -> &CancellationToken {
        &self.cancel
    }

    /// What cancelled the job, if anything did.
    pub(super) fn cause(&self) -> Option<StopCause> {
        self.cancel.is_cancelled().then(|| {
            if self.expired.load(Ordering::SeqCst) {
                StopCause::Duration
            } else {
                StopCause::Cancelled
            }
        })
    }

    /// Why a stopped job ended, when `reason` came of the time limit.
    pub(super) fn explain(&self, reason: Option<String>) -> Option<String> {
        let Some(limit) = self.limit.filter(|_| self.expired.load(Ordering::SeqCst)) else {
            return reason;
        };
        let text = format!("reached the time limit of {} s", limit.as_secs());
        Some(match reason {
            Some(reason) if reason != "cancelled" => format!("{text} ({reason})"),
            _ => text,
        })
    }
}

impl Drop for Deadline {
    fn drop(&mut self) {
        if let Some(timer) = &self.timer {
            timer.abort();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cancelled() -> Option<String> {
        Some("cancelled".into())
    }

    #[tokio::test]
    async fn the_time_limit_cancels_the_job_and_says_so() {
        let outer = CancellationToken::new();
        let deadline = Deadline::start(&outer, Some(Duration::from_millis(1)));
        deadline.token().cancelled().await;
        assert!(!outer.is_cancelled(), "other jobs go on");
        assert_eq!(deadline.cause(), Some(StopCause::Duration));
        let limit = "reached the time limit of 0 s";
        assert_eq!(deadline.explain(cancelled()).as_deref(), Some(limit));
        assert_eq!(
            deadline.explain(Some("no fetch".into())),
            Some(format!("{limit} (no fetch)"))
        );
    }

    #[tokio::test]
    async fn a_persons_cancel_is_not_the_time_limit() {
        for limit in [None, Some(Duration::from_secs(3600))] {
            let outer = CancellationToken::new();
            let deadline = Deadline::start(&outer, limit);
            assert!(!deadline.token().is_cancelled());
            assert_eq!(deadline.cause(), None);
            outer.cancel();
            assert_eq!(deadline.cause(), Some(StopCause::Cancelled));
            assert!(deadline.token().is_cancelled());
            assert_eq!(deadline.explain(cancelled()), cancelled());
        }
    }
}
