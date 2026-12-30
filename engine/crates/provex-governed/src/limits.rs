//! The contract's limits as the engine applies them (ADR-C04 D5).

use std::cmp::Ordering;
use std::time::Duration;

use aegis_router::{BudgetLimits, JobLimits};
use provex_contract::{PositiveInt, RunContract};

use crate::RejectReason;

/// Every conversion that cannot be exact errs on the strict side.
pub(crate) fn of(contract: &RunContract) -> Result<JobLimits, RejectReason> {
    Ok(JobLimits {
        budget: BudgetLimits {
            max_cost_usd: usd_rounded_down(&contract.max_budget_usd)
                .ok_or(RejectReason::Malformed)?,
            max_model_calls: capped(&contract.max_iterations),
        },
        max_duration: Duration::from_secs(contract.max_duration_min.get().saturating_mul(60)),
        loop_threshold: capped(&contract.loop_threshold),
    })
}

fn capped(value: &PositiveInt) -> u32 {
    u32::try_from(value.get()).unwrap_or(u32::MAX)
}

/// The largest `f64` that is not above `decimal`. The ledger counts in `f64`; this is the one place
/// where the contract's decimal becomes one.
fn usd_rounded_down(decimal: &str) -> Option<f64> {
    let nearest: f64 = decimal.parse().ok()?;
    Some(match exact_cmp(nearest, decimal) {
        Ordering::Greater => nearest.next_down(),
        Ordering::Less | Ordering::Equal => nearest,
    })
}

/// Compares the exact value of `float` with a plain decimal without leading zeros.
fn exact_cmp(float: f64, decimal: &str) -> Ordering {
    /// No `f64` has more digits after the point.
    const DIGITS: usize = 1074;
    let (whole, fraction) = decimal.split_once('.').unwrap_or((decimal, ""));
    let exact = format!("{float:.DIGITS$}");
    let padded = format!("{whole}.{fraction:0<DIGITS$}");
    exact
        .len()
        .cmp(&padded.len())
        .then_with(|| exact.cmp(&padded))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_budget_is_never_rounded_up() {
        for exact in ["2.5", "4", "0.25", "999999999999.5"] {
            assert_eq!(usd_rounded_down(exact), exact.parse().ok(), "{exact}");
        }
        // The nearest f64 of 0.1 is above it, that of 0.3 below it.
        assert_eq!(usd_rounded_down("0.1"), Some(0.1_f64.next_down()));
        assert_eq!(usd_rounded_down("0.3"), Some(0.3));
        assert_eq!(usd_rounded_down("10.1"), Some(10.1));
        assert_eq!(usd_rounded_down("0.000001"), Some(0.000001));
        for text in ["0.1", "0.3", "10.1", "0.000001", "123456789012.123456"] {
            let usd = usd_rounded_down(text).expect("a number");
            assert_ne!(exact_cmp(usd, text), Ordering::Greater, "{text}");
            assert_eq!(exact_cmp(usd.next_up(), text), Ordering::Greater, "{text}");
        }
    }

    #[test]
    fn a_limit_beyond_the_engines_range_is_capped() {
        let limit = |n: u64| PositiveInt(n.try_into().expect("positive"));
        assert_eq!(capped(&limit(60)), 60);
        assert_eq!(capped(&limit(9_007_199_254_740_991)), u32::MAX);
    }
}
