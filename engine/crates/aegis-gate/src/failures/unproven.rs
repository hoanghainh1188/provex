//! What a failed rerun does not prove (#161). A suspect missing from its
//! failures is flaky only if the run got to it: one that crashed first, or
//! whose test binary or package did, says nothing about it.

use std::collections::BTreeSet;

use aegis_lang::{CustomHarness, TestOutput};

use super::js::UNHANDLED_ERRORS;
use super::{DID_NOT_FINISH, Harness, dbt, failing_tests_with, go_test, libtest_binary};
use crate::command::truncated;

/// The `suspects` a rerun that exited non-zero says nothing about: not in
/// its failures, and not shown to have run. All of them when it names no
/// failing test, as its exit code then has no known reason, or when its log
/// lost its middle, and maybe failures with it (#868).
pub(crate) fn unproven(
    format: TestOutput,
    custom: Option<&CustomHarness>,
    output: &str,
    suspects: &BTreeSet<String>,
) -> BTreeSet<String> {
    let failing = failing_tests_with(format, custom, output);
    let ran: Box<dyn Fn(&str) -> bool> = if failing.is_empty() || truncated(output) {
        Box::new(|_| false)
    } else {
        match format {
            TestOutput::Libtest => {
                let harness = custom.and_then(Harness::of);
                let binaries = libtest_binaries(output, harness.as_ref());
                Box::new(move |id| {
                    let (binary, test) = id.split_once("::").unwrap_or(("", id));
                    shows(&binaries, binary, test)
                })
            }
            TestOutput::GoTest => {
                let packages = go_test::finished(output);
                Box::new(move |id| {
                    id.split_once("::")
                        .is_some_and(|(package, _)| packages.contains(package))
                })
            }
            // These say only for the whole run whether it finished.
            TestOutput::Pytest
            | TestOutput::Surefire
            | TestOutput::JestVitest
            | TestOutput::Dotnet
            | TestOutput::Phpunit
            | TestOutput::Gradle
            | TestOutput::Dbt
            | TestOutput::CheckovJson
            | TestOutput::TofuPlanJson => {
                // An error outside any test may have cost any file its tests.
                let stopped = failing
                    .iter()
                    .any(|id| id.ends_with(DID_NOT_FINISH) || id == UNHANDLED_ERRORS)
                    || (format == TestOutput::Pytest && pytest_stopped(output));
                let failing = failing.clone();
                Box::new(move |id| {
                    !stopped
                        && !failing.iter().any(|f| holds(f, id))
                        && !(format == TestOutput::Dbt && dbt::skipped(output, id))
                })
            }
        }
    };
    suspects
        .iter()
        .filter(|id| !failing.contains(*id) && !ran(id))
        .cloned()
        .collect()
}

/// Whether `whole`, a file, module or class that failed before its tests ran
/// (an import error, a setup method), holds the test `id`.
fn holds(whole: &str, id: &str) -> bool {
    id.strip_prefix(whole).is_some_and(|rest| {
        ["::", " > ", ".", "#", "$"]
            .iter()
            .any(|s| rest.starts_with(s))
    })
}

/// pytest says why it stopped early between exclamation marks: an error at
/// collection, `pytest.exit`, `--maxfail`. That line comes after the failing
/// tests; before them, one like it is a test's own output.
fn pytest_stopped(output: &str) -> bool {
    let summary = output
        .rfind("short test summary info")
        .map_or(output, |at| &output[at..]);
    summary
        .lines()
        .map(str::trim)
        .any(|l| l.starts_with("!!!") && l.ends_with("!!!") && l.contains(' '))
}

/// What one libtest binary printed.
#[derive(Default)]
struct Binary {
    name: String,
    finished: bool,
    /// It said `running 0 tests`.
    empty: bool,
    tests: BTreeSet<String>,
}

/// Whether `test` of the binary `name` ran. Several binaries can have that
/// name (a crate's library and its program, `tests/it.rs` in two crates):
/// one that finished and names the test is enough, as the output does not say
/// which crate a binary is from. Those that name none
/// (their own harness, `--quiet`) show only that they finished, so all of
/// that name must have.
fn shows(binaries: &[Binary], name: &str, test: &str) -> bool {
    let named = || binaries.iter().filter(|b| b.name == name);
    if named().any(|b| b.finished && b.tests.contains(test)) {
        return true;
    }
    named().all(|b| b.finished)
        && named().any(|b| !b.empty && (test == DID_NOT_FINISH || b.tests.is_empty()))
}

fn libtest_binaries(output: &str, harness: Option<&Harness>) -> Vec<Binary> {
    let mut binaries: Vec<Binary> = Vec::new();
    for line in output.lines().map(str::trim) {
        if let Some(name) = libtest_binary(line) {
            binaries.push(Binary {
                name,
                ..Binary::default()
            });
            continue;
        }
        let Some(binary) = binaries.last_mut() else {
            continue;
        };
        if line.starts_with("test result: ") || harness.is_some_and(|h| h.finished(line)) {
            binary.finished = true;
        } else if line == "running 0 tests" {
            binary.empty = true;
        } else if let Some((test, _)) = line
            .strip_prefix("test ")
            .and_then(|l| l.split_once(" ..."))
        {
            binary.tests.insert(test.to_owned());
        }
    }
    binaries
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ids(list: &[&str]) -> BTreeSet<String> {
        list.iter().map(|s| (*s).to_owned()).collect()
    }

    #[test]
    fn a_marker_for_the_whole_run_leaves_every_suspect_unproven() {
        let crashed = [
            (TestOutput::Pytest, "Fatal Python error: Aborted\n"),
            (TestOutput::JestVitest, " FAIL  a.test.js > b\n"),
            (TestOutput::Phpunit, "PHP Fatal error: x\n"),
            (TestOutput::Dbt, "Compilation Error\n"),
            (
                TestOutput::Dotnet,
                "  Failed A.B [1 ms]\nThe active test run was aborted\n",
            ),
            (
                TestOutput::Surefire,
                "The forked VM terminated without properly saying goodbye\n",
            ),
            (
                TestOutput::Gradle,
                "Test process encountered an unexpected problem.\n",
            ),
        ];
        let suspects = ids(&["x", "y"]);
        for (format, output) in crashed {
            assert_eq!(
                unproven(format, None, output, &suspects),
                suspects,
                "{format:?}"
            );
        }
        let finished = "FAILED x - assert 0\n=== 1 failed, 1 passed in 0.10s ===\n";
        assert!(unproven(TestOutput::Pytest, None, finished, &suspects).is_empty());
        // The lost middle of a log may have named `y`.
        let lost = format!("{} 9 bytes\n{finished}", crate::command::TRUNCATED);
        assert_eq!(
            unproven(TestOutput::Pytest, None, &lost, &suspects),
            ids(&["y"])
        );
    }

    #[test]
    fn a_go_package_proves_its_own_tests_only_when_it_finished() {
        let suspects = ids(&["m/a::TestX", "m/b::TestX", "m/c::TestX", "m/d::TestX"]);
        // Printed by Go 1.27, traces shortened: `b` panicked in another
        // test, `c` did not build, `d` is missing.
        let output = "--- FAIL: TestY (0.00s)\n    a_test.go:3: 1\nFAIL\nFAIL\tm/a\t0.486s\n\
                      --- FAIL: TestY (0.00s)\npanic: boom [recovered, repanicked]\n\n\
                      goroutine 7 [running]:\nFAIL\tm/b\t0.486s\n\
                      FAIL\tm/c [build failed]\nFAIL\n";
        assert_eq!(
            unproven(TestOutput::GoTest, None, output, &suspects),
            ids(&["m/b::TestX", "m/c::TestX", "m/d::TestX"])
        );
        // `-cover`; a package where the selection matched nothing; a
        // subprocess's exit code in the output of a run that finished.
        let output = "exit status 2\n--- FAIL: TestY (0.00s)\nFAIL\ncoverage: 50.0% of statements\n\
                      FAIL\tm/a\t0.369s\nok  \tm/b\t0.367s [no tests to run]\n\
                      ok  \tm/c\t0.367s\tcoverage: 50.0% of statements\n\
                      exit status 1\nFAIL\tm/d\t0.1s\nFAIL\n";
        assert_eq!(
            unproven(TestOutput::GoTest, None, output, &suspects),
            ids(&["m/b::TestX", "m/d::TestX"])
        );
    }

    #[test]
    fn a_go_package_that_fails_after_its_tests_finished() {
        let suspects = ids(&["m/a::TestX"]);
        let run = |output: &str| unproven(TestOutput::GoTest, None, output, &suspects);
        assert!(run("PASS\ngoleak: leaked goroutine\nFAIL\tm/a\t0.6s\nFAIL\n").is_empty());
        // A test printed the closing line itself, then the binary crashed.
        let printed = "FAIL\npanic: boom\n\ngoroutine 8 [running]:\nFAIL\tm/a\t0.4s\nFAIL\n";
        assert_eq!(run(printed), suspects);
    }

    #[test]
    fn a_pytest_run_that_stops_early_leaves_its_suspects_unproven() {
        let suspects = ids(&["tests/test_a.py::test_x"]);
        let run = |output: &str| unproven(TestOutput::Pytest, None, output, &suspects);
        let summary = "=== short test summary info ===\n";
        for (failed, stopped) in [
            ("ERROR tests/test_a.py", ""),
            (
                "ERROR tests/test_b.py",
                "!!!!!! Interrupted: 1 error during collection !!!!!!\n",
            ),
            (
                "FAILED tests/test_b.py::test_y",
                "!!!!!! _pytest.outcomes.Exit: bye !!!!!!\n",
            ),
            (
                "FAILED tests/test_b.py::test_y",
                "!!!!!! stopping after 1 failures !!!!!!\n",
            ),
        ] {
            let output = format!("{summary}{failed}\n{stopped}=== 1 failed in 0.04s ===\n");
            assert_eq!(run(&output), suspects, "{output}");
        }
        let other = format!(
            "!!! OLD API !!!\n{summary}ERROR tests/test_b.py\n=== 1 passed, 1 error in 0.04s ===\n"
        );
        assert!(run(&other).is_empty());
    }

    #[test]
    fn a_file_or_class_that_failed_as_a_whole_leaves_its_tests_unproven() {
        let jest = "FAIL a.test.js\n  ● Test suite failed to run\n\nTests: 1 passed, 1 total\n";
        let vitest = "⎯⎯⎯ Unhandled Errors ⎯⎯⎯\n Test Files  1 passed (2)\n";
        let surefire = "[ERROR] ex.A -- Time elapsed: 0.01 s <<< ERROR!\n";
        let gradle = "aegis-gradle FAILED ex.A#initializationError\n";
        for (format, output, held, other) in [
            (
                TestOutput::JestVitest,
                jest,
                "a.test.js > x",
                "b.test.js > x",
            ),
            (TestOutput::Surefire, surefire, "ex.A.x", "ex.Ab.x"),
            (TestOutput::Gradle, gradle, "ex.A#x", "ex.Ab#x"),
            (TestOutput::Gradle, gradle, "ex.A$In#x", "ex.Ab#x"),
        ] {
            assert_eq!(
                unproven(format, None, output, &ids(&[held, other])),
                ids(&[held]),
                "{format:?}"
            );
        }
        let any = ids(&["b.test.js > x"]);
        assert_eq!(unproven(TestOutput::JestVitest, None, vitest, &any), any);
    }

    #[test]
    fn a_dbt_test_skipped_for_its_upstream_is_unproven() {
        let output = "10:24:08  21 of 24 SKIP test unique_orders_id .......... [SKIP]\n\
                      10:24:08  [ERROR]: in model orders (models/orders.sql)\n\
                      10:24:08  Done. PASS=1 WARN=0 ERROR=1 SKIP=1 TOTAL=3\n";
        let suspects = ids(&["unique_orders_id", "unique_orders"]);
        assert_eq!(
            unproven(TestOutput::Dbt, None, output, &suspects),
            ids(&["unique_orders_id"])
        );
    }

    #[test]
    fn binaries_of_one_name_in_two_crates_stay_apart() {
        let it = |body: &str| format!("Running tests/it.rs (target/debug/deps/it-1)\n{body}");
        let flaky = it("running 1 test\ntest b ... ok\ntest result: FAILED. 1 passed; 1 failed\n");
        let aborts = it("running 1 test\n");
        let empty = it("running 0 tests\ntest result: ok. 0 passed; 0 failed\n");
        let other = "Running tests/z.rs (target/debug/deps/z-1)\nrunning 1 test\n";
        let suspects = ids(&["it::b"]);
        let run = |output: &str| unproven(TestOutput::Libtest, None, output, &suspects);
        // The other crate's aborts, as it does on the base.
        assert!(run(&format!("{aborts}{flaky}")).is_empty());
        // The other crate's had nothing to run, and Cargo stopped after `z`.
        assert_eq!(run(&format!("{empty}{other}")), suspects);
    }

    #[test]
    fn a_library_and_a_program_of_one_name_must_both_finish() {
        let lib = "Running unittests src/lib.rs (target/debug/deps/fx-1)\n\
                   test a ... FAILED\ntest result: FAILED. 0 passed; 1 failed\n";
        let main = "Running unittests src/main.rs (target/debug/deps/fx-2)\ntest b ... ok\n";
        let suspects = ids(&["fx::b"]);
        // The program never started; it aborted; it finished.
        let run = |output: &str| unproven(TestOutput::Libtest, None, output, &suspects);
        assert_eq!(run(lib), suspects);
        assert_eq!(run(&format!("{lib}{main}")), suspects);
        let done = format!("{lib}{main}test result: ok. 1 passed; 0 failed\n");
        assert!(run(&done).is_empty());
    }

    #[test]
    fn a_custom_harness_proves_by_its_end_line() {
        let custom = CustomHarness {
            failure: r"^❌ (\S+)".to_owned(),
            finished: Some(r"^\d+ passed, \d+ failed".to_owned()),
        };
        let suspects = ids(&["tests::a"]);
        let output = "Running tests/tests.rs (target/debug/deps/tests-1)\n❌ b\n";
        let run = |output: &str| unproven(TestOutput::Libtest, Some(&custom), output, &suspects);
        assert_eq!(run(output), suspects);
        assert!(run(&format!("{output}1 passed, 1 failed\n")).is_empty());
    }
}
