//! The time limit of a Run Contract (ADR-C04 D5).

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use aegis_ledger::{JobObserver, StopCause};
use tokio::task::JoinHandle;
use tokio_util::sync::CancellationToken;

use crate::RunConfig;

/// How long a stopped job under a Run Contract has to end by itself: its
/// tool servers closed, their containers removed (ADR-C05 D8).
const CLEANUP: Duration = Duration::from_secs(10);

/// The token that cuts off a model call, a tool call or a tool server's
/// start: `cancel` under a Run Contract (ADR-C04 D6). Any other job ends the
/// call in flight first, so its token is never cancelled.
pub(crate) fn interrupt(cfg: &RunConfig, cancel: &CancellationToken) -> CancellationToken {
    if cfg.contract_limits.is_some() {
        cancel.clone()
    } else {
        CancellationToken::new()
    }
}

/// `job`, given up once `interrupt` was cancelled [`CLEANUP`] ago: `None`.
/// Dropping it kills the processes it still has.
pub(super) async fn bounded<T>(
    interrupt: &CancellationToken,
    job: impl Future<Output = T>,
) -> Option<T> {
    let overdue = async {
        interrupt.cancelled().await;
        tokio::time::sleep(CLEANUP).await;
    };
    tokio::select! {
        biased;
        ended = job => Some(ended),
        () = overdue => None,
    }
}

/// Cancels a job when its time is up, as a person's cancel does.
pub(super) struct Deadline {
    cancel: CancellationToken,
    limit: Option<Duration>,
    expired: Arc<AtomicBool>,
    timer: Option<JoinHandle<()>>,
}

impl Deadline {
    /// The job's time is up once `limit` passed, of which it already had
    /// `used`; `observer` is told. Without a `limit` only `outer` cancels
    /// the job. A job with no time left is cancelled on return.
    pub(super) fn start(
        outer: &CancellationToken,
        limit: Option<Duration>,
        used: Duration,
        observer: Option<Arc<dyn JobObserver>>,
    ) -> Self {
        let cancel = outer.child_token();
        let expired = Arc::new(AtomicBool::new(false));
        let expire = {
            let (cancel, expired) = (cancel.clone(), Arc::clone(&expired));
            move || {
                expired.store(true, Ordering::SeqCst);
                if let Some(observer) = observer {
                    observer.time_is_up();
                }
                cancel.cancel();
            }
        };
        let timer = match limit.map(|limit| limit.saturating_sub(used)) {
            // A job a person already cancelled did not run out of time.
            _ if cancel.is_cancelled() => None,
            None => None,
            Some(Duration::ZERO) => {
                expire();
                None
            }
            Some(left) => {
                let cancel = cancel.clone();
                Some(tokio::spawn(async move {
                    tokio::select! {
                        biased;
                        () = cancel.cancelled() => {}
                        () = tokio::time::sleep(left) => expire(),
                    }
                }))
            }
        };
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
        let deadline =
            Deadline::start(&outer, Some(Duration::from_millis(1)), Duration::ZERO, None);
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
            let deadline = Deadline::start(&outer, limit, Duration::ZERO, None);
            assert!(!deadline.token().is_cancelled());
            assert_eq!(deadline.cause(), None);
            outer.cancel();
            assert_eq!(deadline.cause(), Some(StopCause::Cancelled));
            assert!(deadline.token().is_cancelled());
            assert_eq!(deadline.explain(cancelled()), cancelled());
        }
    }

    #[tokio::test(start_paused = true)]
    async fn the_time_used_before_counts() {
        let outer = CancellationToken::new();
        let limit = Some(Duration::from_secs(60));
        let deadline = Deadline::start(&outer, limit, Duration::from_secs(50), None);
        let started = tokio::time::Instant::now();
        deadline.token().cancelled().await;
        assert_eq!(started.elapsed().as_secs(), 10);

        let late = Deadline::start(&outer, limit, Duration::from_secs(61), None);
        assert_eq!(late.cause(), Some(StopCause::Duration), "at once");
    }

    #[tokio::test(start_paused = true)]
    async fn a_job_that_does_not_end_after_its_stop_is_given_up() {
        let stop = CancellationToken::new();
        assert_eq!(bounded(&stop, async { 1 }).await, Some(1));
        stop.cancel();
        let slow = async { tokio::time::sleep(Duration::from_secs(9)).await };
        assert_eq!(bounded(&stop, slow).await, Some(()));
        assert_eq!(bounded(&stop, std::future::pending::<()>()).await, None);
    }
}
