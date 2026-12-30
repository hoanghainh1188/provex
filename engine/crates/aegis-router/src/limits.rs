//! The limits a signed Run Contract sets for a job (ADR-C04 D5).

use std::time::Duration;

use aegis_orchestrator::TurnRecord;
use serde::{Deserialize, Serialize};

use crate::BudgetLimits;

/// Every limit of a governed job. They replace `[budget]` and the language
/// profile's call cap.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct JobLimits {
    pub budget: BudgetLimits,
    /// Wall-clock time of the whole job, the gate included.
    pub max_duration: Duration,
    /// The job stops when the same tool call comes more than this many
    /// times in a row.
    pub loop_threshold: u32,
}

/// The same tool call made again and again: equal name and equal input,
/// with no other call in between (ADR-M42 §2.7). Kept over the whole
/// Core/Expert loop of a job, escalation and checkpoints included.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct ToolRepeats {
    last: Option<(String, [u8; 32])>,
    in_a_row: u32,
    longest: u32,
}

impl ToolRepeats {
    /// The count once the calls of `turns` are made too.
    pub fn after(&self, turns: &[TurnRecord]) -> Self {
        let calls = turns.iter().flat_map(|t| &t.tool_calls);
        calls.fold(self.clone(), |seen, call| {
            let key = (call.name.clone(), call.input_sha256);
            let in_a_row = match &seen.last {
                Some(last) if *last == key => seen.in_a_row.saturating_add(1),
                _ => 1,
            };
            Self {
                last: Some(key),
                in_a_row,
                longest: seen.longest.max(in_a_row),
            }
        })
    }

    /// The longest row so far. One turn can hold several calls, so a row may
    /// have ended before anyone looks.
    pub fn longest(&self) -> u32 {
        self.longest
    }
}

#[cfg(test)]
mod tests {
    use aegis_orchestrator::ToolCallRecord;
    use aegis_provider::Usage;

    use super::*;

    fn turn(calls: &[(&str, u8)]) -> TurnRecord {
        TurnRecord {
            model: "core".into(),
            usage: Usage::default(),
            stop_reason: None,
            attempts: 1,
            tool_calls: calls
                .iter()
                .map(|(name, input)| ToolCallRecord {
                    name: (*name).into(),
                    is_error: false,
                    target: None,
                    input_sha256: [*input; 32],
                })
                .collect(),
        }
    }

    fn longest(turns: &[TurnRecord]) -> u32 {
        ToolRepeats::default().after(turns).longest()
    }

    #[test]
    fn only_equal_calls_next_to_each_other_count() {
        assert_eq!(longest(&[]), 0);
        assert_eq!(longest(&[turn(&[("read", 1)])]), 1);
        assert_eq!(
            longest(&[turn(&[("read", 1)]), turn(&[]), turn(&[("read", 1)])]),
            2,
            "a turn without a call does not break the row"
        );
        assert_eq!(longest(&[turn(&[("read", 1), ("read", 2)])]), 1);
        assert_eq!(longest(&[turn(&[("read", 1), ("edit", 1)])]), 1);
        assert_eq!(
            longest(&[turn(&[("read", 1), ("edit", 1), ("read", 1)])]),
            1
        );
    }

    #[test]
    fn a_row_that_ended_within_a_turn_is_still_seen() {
        let calls = [("read", 1), ("read", 1), ("read", 1), ("edit", 2)];
        assert_eq!(longest(&[turn(&calls)]), 3);
    }

    #[test]
    fn a_row_goes_on_over_loops_and_checkpoints() {
        let first = ToolRepeats::default().after(&[turn(&[("read", 1), ("read", 1)])]);
        let kept: ToolRepeats =
            serde_json::from_str(&serde_json::to_string(&first).unwrap()).unwrap();
        assert_eq!(kept, first);
        assert_eq!(kept.after(&[turn(&[("read", 1)])]).longest(), 3);
    }
}
