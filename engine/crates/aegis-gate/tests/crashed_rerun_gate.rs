//! A rerun of suspected flakes that exits non-zero without getting to them
//! proves nothing (#161): a test counts as flaky only when a rerun shows
//! that it ran and did not fail. A script stands in for the runner and
//! prints one saved log per run: the suite, the suite on the base (the copy
//! without `.git`), a suspect alone, and the whole suite again.
#![cfg(unix)]

use crate::common;

use aegis_gate::{StepName, StepReport, StepStatus};
use aegis_lang::Language;
use common::{Repo, profile};

const RUNNER: &str = r#"#!/bin/sh
if [ "$1" = one ]; then run=one
  if [ -e "$TMPDIR/one-ran" ] && [ -e ci/then.log ]; then run=then; fi
  : > "$TMPDIR/one-ran"
elif [ ! -e .git ]; then run=base
elif [ -e "$TMPDIR/suite-ran" ]; then run=again
else run=suite; : > "$TMPDIR/suite-ran"; fi
cat "ci/$run.log"
[ "$(cat "ci/$run.exit")" = -9 ] && kill -9 $$
exit "$(cat "ci/$run.exit")"
"#;

/// A run: its exit code (-9: killed by that signal) and its output.
type Run<'a> = (i32, &'a str);

struct Runs<'a> {
    suite: Run<'a>,
    base: Run<'a>,
    /// A suspect alone; `None` when the profile cannot run one.
    one: Option<Run<'a>>,
    /// The suspects alone from the second time; `None`: as `one`.
    then: Option<Run<'a>>,
    again: Run<'a>,
}

fn test_step(format: &str, runs: &Runs<'_>) -> StepReport {
    let repo = Repo::new("python", &[]);
    repo.write("ci/run.sh", RUNNER);
    let all = [
        ("suite", Some(runs.suite)),
        ("base", Some(runs.base)),
        ("one", runs.one),
        ("then", runs.then),
        ("again", Some(runs.again)),
    ];
    for (name, (exit, log)) in all.into_iter().filter_map(|(n, r)| Some((n, r?))) {
        repo.write(&format!("ci/{name}.log"), log);
        repo.write(&format!("ci/{name}.exit"), &exit.to_string());
    }
    repo.commit_base("fake runner");
    repo.write("README.md", "tidied\n");
    let one = runs.one.map_or(
        "",
        |_| r#"repro_test = ["sh", "ci/run.sh", "one", "{test}"]"#,
    );
    let gate = format!(
        r#"
[gate]
format = false
lint = ["true"]
coverage = false
test = ["sh", "ci/run.sh", "suite"]
test_output = "{format}"
{one}
"#
    );
    let report = repo.gate(&profile(Language::Python, &gate), None);
    report.step(StepName::Test).unwrap().clone()
}

fn logs(step: &StepReport) -> Vec<String> {
    step.logs
        .iter()
        .map(|l| l.file_name().unwrap().to_string_lossy().into_owned())
        .collect()
}

#[track_caller]
fn assert_broken(step: &StepReport, test: &str) {
    assert_eq!(step.status, StepStatus::Failed, "{}", step.detail);
    assert!(
        step.detail
            .contains("1 tests fail that pass on the base revision")
            && step.detail.contains(test),
        "{}",
        step.detail
    );
}

#[track_caller]
fn assert_flaky(step: &StepReport, test: &str) {
    assert_eq!(step.status, StepStatus::Passed, "{}", step.detail);
    assert!(
        step.detail.contains("flaky") && step.detail.contains(test),
        "{}",
        step.detail
    );
}

const PY_BROKEN: Run<'_> = (
    1,
    "=== short test summary info ===\nFAILED tests/test_a.py::test_x - assert 0\n\
     === 1 failed, 1 passed in 0.10s ===\n",
);
const PY_OK: Run<'_> = (0, "=== 2 passed in 0.10s ===\n");
/// The interpreter died: no summary.
const PY_CRASH: Run<'_> = (
    1,
    "=== test session starts ===\ntests/test_a.py Fatal Python error: Aborted\n",
);
const PY_OTHER: Run<'_> = (
    1,
    "=== short test summary info ===\nFAILED tests/test_a.py::test_y - assert 0\n\
     === 1 failed, 1 passed in 0.10s ===\n",
);

#[test]
fn a_crashed_pytest_rerun_clears_no_test() {
    let step = test_step(
        "pytest",
        &Runs {
            suite: PY_BROKEN,
            base: PY_OK,
            one: Some(PY_CRASH),
            then: None,
            again: PY_CRASH,
        },
    );
    assert_broken(&step, "tests/test_a.py::test_x");
    // One crash alone is enough to ask the whole suite.
    assert_eq!(
        logs(&step),
        [
            "test.log",
            "test-base.log",
            "test-rerun-1.log",
            "test-rerun.log"
        ]
    );
}

#[test]
fn a_crashed_whole_pytest_rerun_clears_no_test() {
    let step = test_step(
        "pytest",
        &Runs {
            suite: PY_BROKEN,
            base: PY_OK,
            one: None,
            then: None,
            again: PY_CRASH,
        },
    );
    assert_broken(&step, "tests/test_a.py::test_x");
}

#[test]
fn after_a_crashed_rerun_the_whole_suite_can_still_clear_a_flaky_test() {
    // `PY_OTHER` exits 1 but finished, and `test_x` is not in its failures.
    for again in [PY_OK, PY_OTHER] {
        let step = test_step(
            "pytest",
            &Runs {
                suite: PY_BROKEN,
                base: PY_OK,
                one: Some(PY_CRASH),
                then: None,
                again,
            },
        );
        assert_flaky(&step, "tests/test_a.py::test_x");
    }
}

#[test]
fn a_rerun_killed_by_a_signal_clears_no_test() {
    let step = test_step(
        "pytest",
        &Runs {
            suite: PY_BROKEN,
            base: PY_OK,
            one: None,
            then: None,
            again: (-9, PY_OTHER.1),
        },
    );
    assert_broken(&step, "tests/test_a.py::test_x");
}

const GO_BROKEN: Run<'_> = (
    1,
    "--- FAIL: TestX (0.00s)\n    a_test.go:3: 1\nFAIL\nFAIL\tm/a\t0.486s\nFAIL\n",
);
const GO_OK: Run<'_> = (0, "ok  \tm/a\t0.486s\n");

#[test]
fn a_go_rerun_clears_a_test_only_when_its_package_finished() {
    let step = |again: &str| {
        test_step(
            "go_test",
            &Runs {
                suite: GO_BROKEN,
                base: GO_OK,
                one: None,
                then: None,
                again: (1, again),
            },
        )
    };
    for crashed in [
        "go: cannot start\n",
        "panic: boom\n\ngoroutine 8 [running]:\nFAIL\tm/a\t0.490s\nFAIL\n",
        "--- FAIL: TestY (0.00s)\npanic: boom [recovered, repanicked]\nFAIL\tm/a\t0.490s\nFAIL\n",
    ] {
        assert_broken(&step(crashed), "m/a::TestX");
    }
    let finished = "--- FAIL: TestY (0.00s)\nFAIL\nFAIL\tm/a\t0.486s\nFAIL\n";
    assert_flaky(&step(finished), "m/a::TestX");
}

#[test]
fn what_a_rerun_cleared_stays_cleared_after_a_crash() {
    // Two suspects; alone, `TestX` passes and `TestY` fails, then it crashes.
    let both = "--- FAIL: TestX (0.00s)\n--- FAIL: TestY (0.00s)\nFAIL\nFAIL\tm/a\t0.4s\nFAIL\n";
    let crash = "panic: boom\nFAIL\tm/a\t0.4s\nFAIL\n";
    let one = "--- FAIL: TestY (0.00s)\nFAIL\nFAIL\tm/a\t0.4s\nFAIL\n";
    let step = test_step(
        "go_test",
        &Runs {
            suite: (1, both),
            base: GO_OK,
            one: Some((1, one)),
            then: Some((1, crash)),
            again: (1, crash),
        },
    );
    assert_broken(&step, "m/a::TestY");
}

/// One binary's block of `cargo test` output.
fn binary(name: &str, body: &str) -> String {
    format!(
        "     Running tests/{name}.rs (target/debug/deps/{name}-0a1b)\n\nrunning 1 test\n{body}\n"
    )
}

fn ok(name: &str) -> String {
    binary(name, "test t ... ok\n\ntest result: ok. 1 passed; 0 failed")
}

fn failed(name: &str) -> String {
    binary(
        name,
        "test t ... FAILED\n\ntest result: FAILED. 0 passed; 1 failed",
    )
}

/// Aborts in the middle of its test: no `test result:` line.
fn aborted(name: &str) -> String {
    binary(name, "error: test failed (signal: 6, SIGABRT)")
}

fn libtest(suite: &str, base: Run<'_>, again: &str) -> StepReport {
    test_step(
        "libtest",
        &Runs {
            suite: (101, suite),
            base,
            one: None,
            then: None,
            again: (101, again),
        },
    )
}

#[test]
fn a_libtest_suspect_whose_binary_aborts_or_never_starts_is_not_cleared() {
    let suite = ok("one") + &failed("two");
    let base = ok("one") + &ok("two");
    for again in [ok("one") + &aborted("two"), aborted("one")] {
        let step = libtest(&suite, (0, &base), &again);
        assert_broken(&step, "two::t");
    }
}

#[test]
fn a_flaky_libtest_test_is_cleared_while_another_binary_aborts() {
    let suite = aborted("one") + &failed("two");
    let base = aborted("one") + &ok("two");
    let step = libtest(&suite, (101, &base), &base);
    assert_flaky(&step, "two::t");
}

#[test]
fn a_libtest_binary_that_aborted_is_cleared_only_when_it_finishes() {
    let suite = aborted("one") + &failed("two");
    let base = ok("one") + &failed("two");
    let finished = libtest(&suite, (101, &base), &base);
    assert_flaky(&finished, "one::<did not finish>");

    for again in [suite.clone(), failed("two")] {
        let step = libtest(&suite, (101, &base), &again);
        assert_broken(&step, "one::<did not finish>");
    }
}
