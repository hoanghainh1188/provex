//! The gate whose commands someone else runs (#157, ADR-C05 D2): what it asks for, what it makes
//! of each answer, and that it starts nothing itself.

use crate::common;

use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use aegis_gate::{
    CancelToken, GateError, GateReport, Hardening, Repro, Sandbox, Skip, SonarStep, StepCommand,
    StepEnd, StepName, StepOutput, StepRunner, StepSource, StepStatus, Steps,
};
use aegis_lang::{Language, ResolvedProfile};
use common::{Repo, profile};

/// Programs that are on no machine: the gate itself could not run them.
const PROFILE: &str = r#"
[gate]
format = ["no-such-format"]
lint = ["no-such-lint"]
repro_test = ["no-such-one", "{test}"]
test = ["no-such-suite"]
test_output = "libtest"
coverage = ["no-such-coverage"]
[coverage]
format = "lcov"
path = "lcov.info"
"#;

const OK: &str = "test old ... ok\ntest result: ok. 1 passed; 0 failed\n";
const BROKEN: &str = "test old ... FAILED\ntest result: FAILED. 0 passed; 1 failed\n";

/// How a command ends, by whether it runs on the base and its first word.
type Script = Box<dyn Fn(bool, &str) -> Option<Answer> + Send + Sync>;
type Answer = Result<StepOutput, GateError>;

struct Fake {
    script: Script,
    asked: Mutex<Vec<(bool, StepCommand)>>,
    /// Where a coverage run leaves its report.
    results: PathBuf,
}

impl std::fmt::Debug for Fake {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Fake")
    }
}

fn ended(end: StepEnd, output: &str, truncated: bool) -> StepOutput {
    StepOutput {
        end,
        output: output.to_owned(),
        truncated,
        file: None,
    }
}

fn exited(code: i32, output: &str) -> Option<Answer> {
    Some(Ok(ended(StepEnd::Exited(code), output, false)))
}

impl StepRunner for Fake {
    fn run(&self, source: StepSource<'_>, command: &StepCommand, _: &CancelToken) -> Answer {
        let on_base = matches!(source, StepSource::Base(_));
        self.asked.lock().unwrap().push((on_base, command.clone()));
        let program = command.argv[0].trim_start_matches("no-such-");
        if let Some(answer) = (self.script)(on_base, program) {
            return answer;
        }
        if program == "coverage" {
            std::fs::create_dir_all(&self.results).unwrap();
            std::fs::write(self.results.join("lcov.info"), "TN:\n").unwrap();
        }
        // The reproduction fails without the fix, as it must.
        Ok(match (program, on_base) {
            ("one", true) => ended(
                StepEnd::Exited(101),
                "test repro ... FAILED\ntest result: FAILED. 0 passed; 1 failed\n",
                false,
            ),
            _ => ended(StepEnd::Exited(0), OK, false),
        })
    }
}

struct Ran {
    report: Result<GateReport, GateError>,
    fake: Arc<Fake>,
    repo: Repo,
}

impl Ran {
    fn step(&self, name: StepName) -> &aegis_gate::StepReport {
        self.report.as_ref().unwrap().step(name).unwrap()
    }
}

/// A patch with a fix and its test, through the gate with `script`'s answers.
fn gate(script: Script) -> Ran {
    gate_with(
        script,
        &profile(Language::Rust, PROFILE),
        None,
        None,
        |_| {},
    )
}

fn gate_with(
    script: Script,
    profile: &ResolvedProfile,
    sonar: Option<SonarStep>,
    sandbox: Option<Sandbox>,
    patch: impl FnOnce(&Repo),
) -> Ran {
    let repo = Repo::new("rust", &[]);
    repo.write("tests/repro.rs", "#[test]\nfn repro() {}\n");
    patch(&repo);
    let fake = Arc::new(Fake {
        script,
        asked: Mutex::default(),
        results: repo.work().with_file_name("results"),
    });
    let steps = Steps {
        results: fake.results.clone(),
        runner: fake.clone(),
    };
    let repro = Repro {
        test: "repro".into(),
        files: vec!["tests/repro.rs".into()],
    };
    let report = repo.gate_stepped(profile, Some(&repro), steps, sonar, sandbox);
    Ran { report, fake, repo }
}

#[test]
fn every_command_is_asked_for_and_none_runs_here() {
    let ran = gate(Box::new(|_, _| None));
    let report = ran.report.as_ref().unwrap();
    assert!(report.passed(), "{report:#?}");
    let asked = ran.fake.asked.lock().unwrap();
    let programs: Vec<(bool, &str)> = asked
        .iter()
        .map(|(base, c)| (*base, c.argv[0].trim_start_matches("no-such-")))
        .collect();
    assert_eq!(
        programs,
        [
            (false, "format"),
            (false, "lint"),
            (false, "one"),
            (true, "one"),
            (false, "suite"),
            (false, "coverage"),
        ]
    );
    for (_, command) in asked.iter() {
        assert_eq!(command.folder, "");
        assert_eq!(command.timeout, Duration::from_secs(600));
        // No TMPDIR of this machine, no HOME.
        let names: Vec<&str> = command.env.iter().map(|(k, _)| k.as_str()).collect();
        assert_eq!(names, ["DO_NOT_TRACK", "DBT_SEND_ANONYMOUS_USAGE_STATS"]);
    }
    // The report is where the step ran, not in the change.
    assert!(!ran.repo.dir().join("lcov.info").exists());
    let log = std::fs::read_to_string(&ran.step(StepName::Test).logs[0]).unwrap();
    assert!(log.starts_with("$ no-such-suite\n"), "{log}");
}

/// Each command in turn ends badly: that step fails, whatever its exit code said.
#[test]
fn a_step_that_was_cut_short_does_not_pass() {
    for (program, name) in [
        ("format", StepName::Format),
        ("lint", StepName::Lint),
        ("one", StepName::ReproTest),
        ("suite", StepName::Test),
        ("coverage", StepName::Coverage),
    ] {
        for (end, truncated, says) in [
            (StepEnd::Exited(0), true, "printed more than is kept"),
            (StepEnd::Exited(1), true, "printed more than is kept"),
            (StepEnd::TimedOut, false, "timed out"),
            (StepEnd::OutOfMemory, false, "out of memory"),
        ] {
            // The base too: the same bad end there excuses nothing.
            let ran = gate(Box::new(move |_, p| {
                (p == program).then(|| Ok(ended(end, OK, truncated)))
            }));
            let step = ran.step(name);
            assert_eq!(
                step.status,
                StepStatus::Failed,
                "{program} {end:?}: {step:#?}"
            );
            assert!(
                step.detail.contains(says),
                "{program} {end:?}: {}",
                step.detail
            );
            assert!(!ran.report.as_ref().unwrap().passed());
        }
        let ran = gate(Box::new(move |_, p| {
            (p == program).then(|| Ok(ended(StepEnd::Cancelled, "", false)))
        }));
        let step = ran.step(name);
        assert_eq!(
            step.status,
            StepStatus::Skipped(Skip::Cancelled),
            "{program}"
        );
        assert!(!ran.report.as_ref().unwrap().passed(), "{program}");
    }
}

/// Refused and never started are no result of the patch.
#[test]
fn a_step_that_did_not_run_ends_the_gate_with_an_error() {
    for program in ["format", "lint", "one", "suite", "coverage"] {
        let ran = gate(Box::new(move |_, p| {
            (p == program).then(|| {
                Err(GateError::Spawn {
                    program: "a step".into(),
                    message: "refused".into(),
                })
            })
        }));
        assert!(ran.report.is_err(), "{program}");
    }
}

/// On the base alone: what was lost there cannot show that a failure is old, or that the
/// reproduction failed.
#[test]
fn lost_output_on_the_base_excuses_nothing() {
    let ran = gate(Box::new(|base, program| match (program, base) {
        ("suite", false) => exited(101, BROKEN),
        ("suite", true) => Some(Ok(ended(StepEnd::Exited(101), BROKEN, true))),
        _ => None,
    }));
    let step = ran.step(StepName::Test);
    assert_eq!(step.status, StepStatus::Failed, "{}", step.detail);

    let ran = gate(Box::new(|base, program| {
        (program == "one" && base).then(|| Ok(ended(StepEnd::Exited(101), "", true)))
    }));
    let step = ran.step(StepName::ReproTest);
    assert_eq!(step.status, StepStatus::Failed, "{}", step.detail);

    // A lint that fails the same way on the base passes; not when the base's output was lost.
    for (lost, want) in [(false, StepStatus::Passed), (true, StepStatus::Failed)] {
        let ran = gate(Box::new(move |base, program| {
            (program == "lint").then(|| Ok(ended(StepEnd::Exited(1), "warning: x\n", lost && base)))
        }));
        let step = ran.step(StepName::Lint);
        assert_eq!(step.status, want, "{lost}: {}", step.detail);
    }
}

/// A run of one suspect whose output was lost does not clear it.
#[test]
fn a_rerun_with_lost_output_clears_no_test() {
    let ran = gate(Box::new(|base, program| match (program, base) {
        ("suite", false) => exited(101, BROKEN),
        _ => None,
    }));
    let step = ran.step(StepName::Test);
    assert_eq!(step.status, StepStatus::Passed, "flaky: {}", step.detail);

    let runs = Mutex::new(0);
    let ran = gate(Box::new(move |base, program| match (program, base) {
        ("suite", false) => exited(101, BROKEN),
        ("one", false) => {
            let mut runs = runs.lock().unwrap();
            *runs += 1;
            // The first is the reproduction's own.
            (*runs > 1).then(|| Ok(ended(StepEnd::Exited(0), OK, true)))
        }
        _ => None,
    }));
    let step = ran.step(StepName::Test);
    assert_eq!(step.status, StepStatus::Failed, "{}", step.detail);
}

/// The same for the whole suite, run again when the suspects could not be run alone.
#[test]
fn a_second_suite_run_with_lost_output_clears_no_test() {
    for (lost, want) in [(false, StepStatus::Passed), (true, StepStatus::Failed)] {
        let (ones, suites) = (Mutex::new(0), Mutex::new(0));
        let ran = gate(Box::new(move |base, program| match (program, base) {
            ("suite", false) => {
                let mut suites = suites.lock().unwrap();
                *suites += 1;
                if *suites == 1 {
                    return exited(101, BROKEN);
                }
                Some(Ok(ended(StepEnd::Exited(0), OK, lost)))
            }
            ("one", false) => {
                let mut ones = ones.lock().unwrap();
                *ones += 1;
                // It fails and names no test: unclear.
                if *ones > 1 { exited(101, "") } else { None }
            }
            _ => None,
        }));
        let step = ran.step(StepName::Test);
        assert_eq!(step.status, want, "{lost}: {}", step.detail);
    }
}

/// pytest's output of a run that stopped before its summary: no test is named in it.
const CUT: &str = "============ test session starts ============\ncollected 3 items\n";
const NAMED: &str = "=========== short test summary info ===========\n\
    FAILED tests/repro.py::test_old - assert 1 == 2\n\
    ============ 1 failed, 2 passed in 0.12s ============\n";

/// The gate on pytest's output, whose parser marks a run that did not finish.
fn pytest_gate(script: Script) -> Ran {
    let profile = profile(Language::Rust, &PROFILE.replace("libtest", "pytest"));
    gate_with(script, &profile, None, None, |_| {})
}

const UNFINISHED: [StepEnd; 2] = [StepEnd::TimedOut, StepEnd::OutOfMemory];

/// The failure is the patch's; a run that did not get to the test does not say otherwise.
#[test]
fn a_rerun_that_did_not_finish_clears_no_test() {
    for end in UNFINISHED {
        let (ones, suites) = (Mutex::new(0), Mutex::new(0));
        let ran = pytest_gate(Box::new(move |base, program| {
            let count = match program {
                "one" if base => return exited(1, &NAMED.replace("test_old", "repro")),
                "one" => &ones,
                "suite" if !base => &suites,
                _ => return None,
            };
            let mut count = count.lock().unwrap();
            *count += 1;
            match (program, *count) {
                ("one", 1) => exited(0, "===== 1 passed in 0.1s =====\n"),
                ("suite", 1) => exited(1, NAMED),
                // First the suspect alone, then the whole suite.
                _ => Some(Ok(ended(end, CUT, false))),
            }
        }));
        let step = ran.step(StepName::Test);
        assert_eq!(step.status, StepStatus::Failed, "{end:?}: {}", step.detail);
        let suites = ran.fake.asked.lock().unwrap();
        let suites = suites.iter().filter(|(_, c)| c.argv[0] == "no-such-suite");
        assert_eq!(suites.count(), 3, "with the patch, on the base, and again");
    }
}

/// Neither run has a summary; that does not make the patch's failure an old one.
#[test]
fn a_base_suite_that_did_not_finish_excuses_nothing() {
    for end in UNFINISHED {
        let ran = pytest_gate(Box::new(move |base, program| match (program, base) {
            ("one", true) => exited(1, &NAMED.replace("test_old", "repro")),
            ("suite", false) => exited(1, CUT),
            ("suite", true) => Some(Ok(ended(end, CUT, false))),
            _ => None,
        }));
        let step = ran.step(StepName::Test);
        assert_eq!(step.status, StepStatus::Failed, "{end:?}: {}", step.detail);
        assert!(
            step.detail.contains("on the base revision"),
            "{}",
            step.detail
        );
    }
}

/// On the base the reproduction must fail, not be stopped; with and without its files there.
#[test]
fn a_reproduction_cut_short_on_the_base_proves_nothing() {
    let named = NAMED.replace("test_old", "repro");
    let stops = "!!!!! Interrupted: 1 error during collection !!!!!\n";
    for (end, truncated) in [
        (StepEnd::TimedOut, false),
        (StepEnd::OutOfMemory, false),
        (StepEnd::Exited(1), true),
    ] {
        for with_files in [true, false] {
            let (named, runs) = (named.clone(), Mutex::new(0));
            let ran = pytest_gate(Box::new(move |base, program| {
                if (program, base) != ("one", true) {
                    return None;
                }
                let mut runs = runs.lock().unwrap();
                *runs += 1;
                match (with_files, *runs) {
                    (true, _) => Some(Ok(ended(end, &named, truncated))),
                    (false, 1) => exited(2, stops),
                    (false, _) => Some(Ok(ended(end, stops, truncated))),
                }
            }));
            let step = ran.step(StepName::ReproTest);
            let case = format!("{end:?} {truncated} {with_files}");
            assert_eq!(step.status, StepStatus::Failed, "{case}: {}", step.detail);
        }
    }
}

#[test]
fn a_coverage_report_behind_a_link_is_none() {
    let ran = gate(Box::new(|_, _| None));
    assert_eq!(ran.step(StepName::Coverage).status, StepStatus::Passed);
    let inside = ran.repo.work().with_file_name("results");
    std::fs::remove_file(inside.join("lcov.info")).unwrap();

    let outside = ran.repo.outside("real.info", "TN:\n");
    let ran = gate(Box::new(move |_, program| {
        if program == "coverage" {
            std::fs::create_dir_all(&inside).unwrap();
            let link = inside.join("lcov.info");
            let _ = std::fs::remove_file(&link);
            std::os::unix::fs::symlink(&outside, link).unwrap();
            return exited(0, "");
        }
        None
    }));
    assert_eq!(ran.step(StepName::Coverage).status, StepStatus::Failed);
}

#[test]
fn a_changed_manifest_or_lockfile_fails_at_once() {
    for file in ["Cargo.toml", "Cargo.lock"] {
        let ran = gate_with(
            Box::new(|_, _| None),
            &profile(Language::Rust, PROFILE),
            None,
            None,
            |repo| {
                let text = repo.read(file);
                repo.write(file, &format!("{text}\n# changed\n"));
            },
        );
        let step = ran.step(StepName::Dependencies);
        assert_eq!(step.status, StepStatus::Failed, "{file}: {}", step.detail);
        assert!(ran.fake.asked.lock().unwrap().is_empty(), "{file}");
    }
}

#[test]
fn sonar_is_not_run() {
    let sonar = SonarStep {
        url: "http://127.0.0.1:1".into(),
        token: "t".into(),
        organization: None,
        project_key: "k".into(),
        pull_request: false,
        scanner: vec!["no-such-scanner".into()],
        image: None,
        network: "none".into(),
        cache: None,
        properties: BTreeMap::new(),
        wait: Duration::from_secs(1),
        poll: Duration::from_millis(10),
    };
    let ran = gate_with(
        Box::new(|_, _| None),
        &profile(Language::Rust, PROFILE),
        Some(sonar),
        None,
        |_| {},
    );
    let step = ran.step(StepName::Sonar);
    assert_eq!(step.status, StepStatus::Skipped(Skip::NotConfigured));
    assert!(ran.report.unwrap().passed());
}

#[test]
fn what_needs_a_container_of_its_own_is_refused() {
    let sandbox = Sandbox {
        docker: "no-such-docker".into(),
        image: "i".into(),
        mounts: vec![],
        env: vec![],
        network: None,
        read_only_mounts: true,
        fixed_mounts: vec![],
        hardening: Hardening::default(),
    };
    let rust = profile(Language::Rust, PROFILE);
    let tofu = profile(Language::OpenTofu, "");
    for (profile, sandbox) in [(&rust, Some(sandbox)), (&tofu, None)] {
        let ran = gate_with(Box::new(|_, _| None), profile, None, sandbox, |_| {});
        let error = ran.report.unwrap_err();
        assert!(matches!(error, GateError::InvalidRequest(_)), "{error}");
        assert!(ran.fake.asked.lock().unwrap().is_empty());
    }
}
