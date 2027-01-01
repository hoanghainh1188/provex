//! The steps the runner runs for the engine (ADR-C05 D2, D3): one at a time, offered in every
//! answer to `poll` until the result is there.

use std::num::NonZeroU64;
use std::sync::{Mutex, MutexGuard, PoisonError};

use provex_contract::{StepId, StepRequest, StepResult};
use tokio::sync::oneshot;

/// The step the runner has to run now, and the number of the last one.
#[derive(Debug, Default)]
pub struct Steps {
    /// Held while a step runs: the next one waits.
    turn: tokio::sync::Mutex<()>,
    board: Mutex<Board>,
}

#[derive(Debug, Default)]
struct Board {
    last_id: u64,
    pending: Option<Pending>,
}

#[derive(Debug)]
struct Pending {
    request: StepRequest,
    answer: oneshot::Sender<StepResult>,
}

/// A result for a step that was never asked for.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct UnknownStep;

impl Steps {
    /// Asks the runner for the step `request` makes under the ID it is given, and waits for the
    /// result. Drop the future to take the step back. `None`: no result can come any more.
    pub async fn run(&self, request: impl FnOnce(StepId) -> StepRequest) -> Option<StepResult> {
        let _turn = self.turn.lock().await;
        let (answer, result) = oneshot::channel();
        {
            let mut board = self.board();
            let id = NonZeroU64::MIN.saturating_add(board.last_id);
            board.last_id = id.get();
            board.pending = Some(Pending {
                request: request(StepId(id)),
                answer,
            });
        }
        let _taken_back = TakeBack(self);
        result.await.ok()
    }

    /// The step the runner has to run.
    pub fn pending(&self) -> Option<StepRequest> {
        self.board().pending.as_ref().map(|p| p.request.clone())
    }

    /// Gives the result to who waits for it. One for an earlier step, or for one nobody waits for
    /// any more, changes nothing.
    pub fn answer(&self, result: StepResult) -> Result<(), UnknownStep> {
        let mut board = self.board();
        if result.step_id.get() > board.last_id {
            return Err(UnknownStep);
        }
        if let Some(pending) = board
            .pending
            .take_if(|pending| pending.request.step_id == result.step_id)
        {
            // It fails only when the step was just given up.
            let _ = pending.answer.send(result);
        }
        Ok(())
    }

    fn board(&self) -> MutexGuard<'_, Board> {
        // Every change is one assignment.
        self.board.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

/// Ends the offer with the wait for it.
struct TakeBack<'a>(&'a Steps);

impl Drop for TakeBack<'_> {
    fn drop(&mut self) {
        self.0.board().pending = None;
    }
}
