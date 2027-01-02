//! A job whose commands the runner runs (#157, ADR-C05 D2). The runner is played by a thread that
//! runs each step on this machine, in the folder a container would mount. Every command of the
//! profile goes through a program that works only there, so one the engine or the ACI started
//! itself would fail; `docker` is a program that tells it was called.

use crate::common;
use crate::exec_script;
use crate::lifecycle::{
    Scripted, WIDE, call, create_repro, fix, fixed_answer, governed, issue, platform,
};

use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::Duration;

use aegis_lang::{Language, Profiles};
use aegis_ledger::{MemoryLedger, Outcome};
use aegis_lifecycle::{IssueReport, Platform, RunConfig, run_issue};
use common::{Scratch, git, github, repo_with_bug, tools_ready};
use provex_contract::{StepRequest, StepRequestKind, StepRequestTree};
use provex_governed::{RunnerSteps, StepImage, Steps};
use serde_json::json;
use tokio_util::sync::CancellationToken;

/// Set in a step only.
const IN_A_STEP: &str = "PROVEX_TEST_STEP";

/// What happens while a step runs, before its end is told.
type During = Box<dyn Fn(&StepRequest, &Path) + Send>;

struct Runner {
    asked: Arc<Mutex<Vec<StepRequest>>>,
    over: Arc<AtomicBool>,
    thread: Option<JoinHandle<()>>,
}

impl Runner {
    fn start(steps: Arc<Steps>, state: PathBuf, during: During) -> Self {
        let asked = Arc::new(Mutex::new(Vec::new()));
        let over = Arc::new(AtomicBool::new(false));
        let (seen, stop) = (Arc::clone(&asked), Arc::clone(&over));
        let thread = thread::spawn(move || {
            let mut last = 0;
            while !stop.load(Ordering::SeqCst) {
                let new = steps.pending().filter(|step| step.step_id.get() > last);
                let Some(step) = new else {
                    thread::sleep(Duration::from_millis(5));
                    continue;
                };
                last = step.step_id.get();
                seen.lock().unwrap().push(step.clone());
                let tree = match step.tree {
                    StepRequestTree::Work => "work",
                    StepRequestTree::Base => "base",
                };
                let out = Command::new(step.argv[0].as_str())
                    .args(step.argv[1..].iter().map(|a| a.as_str()))
                    .current_dir(state.join(tree).join(step.folder.as_str()))
                    .env(IN_A_STEP, "1")
                    .output()
                    .unwrap();
                during(&step, &state);
                let output = [out.stdout, out.stderr].concat();
                let result = json!({
                    "api_version": 1,
                    "step_id": step.step_id,
                    "ended": "exited",
                    "exit_code": out.status.code(),
                    "output": String::from_utf8_lossy(&output),
                    "output_truncated": false,
                });
                steps
                    .answer(serde_json::from_value(result).unwrap())
                    .unwrap();
            }
        });
        Self {
            asked,
            over,
            thread: Some(thread),
        }
    }

    /// The program of each step after the one that checks where it runs.
    fn commands(&self) -> Vec<(StepRequestKind, StepRequestTree, String)> {
        let asked = self.asked.lock().unwrap();
        asked
            .iter()
            .map(|s| {
                let argv: Vec<&str> = s.argv.iter().map(|a| a.as_str()).collect();
                (s.kind, s.tree, argv.join(" "))
            })
            .collect()
    }

    fn end(mut self) {
        self.over.store(true, Ordering::SeqCst);
        self.thread.take().unwrap().join().unwrap();
    }
}

/// The run's configuration, with the sandbox on as a file could have it.
fn config(scratch: &Scratch, during: During) -> (RunConfig, Runner) {
    let root = &scratch.0;
    let only_in_a_step = root.join("in-a-step");
    exec_script::write_executable(
        &only_in_a_step,
        &format!("#!/bin/sh\n[ \"${IN_A_STEP}\" = 1 ] || exit 99\nexec \"$@\"\n"),
    );
    let docker = root.join("docker");
    let called = root.join("docker-called").display().to_string();
    exec_script::write_executable(&docker, &format!("#!/bin/sh\necho \"$@\" >> '{called}'\n"));

    let mut config = governed(scratch, WIDE);
    config.run.sandbox = true;
    config.run.docker = docker.display().to_string();
    // No step can reach a server, so its missing token is no reason to stop.
    let sonar =
        "url = \"http://127.0.0.1:1\"\ntoken_env = \"PROVEX_TEST_UNSET\"\nproject_key = \"k\"";
    config.sonar = Some(toml::from_str(sonar).unwrap());
    let program = only_in_a_step.display().to_string();
    let step = |argv: &[&str]| -> toml::Value {
        let argv: Vec<&str> = [program.as_str()]
            .into_iter()
            .chain(argv.to_vec())
            .collect();
        argv.into()
    };
    let overrides = &mut config.repo.overrides;
    overrides.insert("fetch".into(), step(&["cargo", "fetch", "--locked"]));
    let format = ["rustfmt", "--edition", "2021", "--emit", "stdout"];
    overrides.insert("edit_format".into(), step(&format));
    overrides.insert("edit_stdin".into(), true.into());
    let gate = overrides["gate"].as_table_mut().unwrap();
    let report =
        "printf 'TN:\\nSF:src/lib.rs\\nDA:1,1\\nLF:10\\nLH:9\\nend_of_record\\n' > lcov.info";
    for (name, argv) in [
        ("format", &["cargo", "fmt", "--all", "--check"][..]),
        ("lint", &["cargo", "clippy", "--all-targets"]),
        ("repro_test", &["cargo", "test", "--", "--exact", "{test}"]),
        ("test", &["cargo", "test", "--no-fail-fast"]),
        ("coverage", &["sh", "-c", report]),
    ] {
        gate.insert(name.into(), step(argv));
    }

    let state = root.join("volume");
    std::fs::create_dir(&state).unwrap();
    let board = Arc::new(Steps::default());
    let image = StepImage {
        digest: format!("sha256:{}", "a".repeat(64))
            .as_str()
            .try_into()
            .unwrap(),
        caches: vec![],
    };
    let profiles = Profiles::builtin().unwrap();
    let rust = profiles.get(Language::Rust).unwrap();
    let steps = RunnerSteps::new(Arc::clone(&board), &state, image, rust).unwrap();
    config.run.steps = Some(Arc::new(steps));
    (config, Runner::start(board, state, during))
}

async fn run(
    platform: &Arc<Platform<Scripted, MemoryLedger>>,
    cancel: &CancellationToken,
) -> IssueReport {
    run_issue(Arc::clone(platform), issue(), cancel.clone())
        .await
        .unwrap()
}

#[tokio::test(flavor = "multi_thread")]
async fn a_bug_is_fixed_with_every_command_a_step_of_the_runner() {
    if !tools_ready() {
        return;
    }
    let scratch = repo_with_bug();
    let server = github().await;
    let (mut config, runner) = config(&scratch, Box::new(|_, _| {}));
    config.repo.fork.api = server.uri();
    let model = Scripted::new(
        vec![
            create_repro("t1"),
            call("t2", "run_tests", json!({"test": "fourth_item_is_refused"})),
            fix("t3"),
            call("t4", "run_tests", json!({"test": "fourth_item_is_refused"})),
            fixed_answer(),
        ],
        vec![],
    );
    let p = platform(config, model);
    let report = run(&p, &CancellationToken::new()).await;
    assert_eq!(report.outcome, Outcome::PrOpened, "{report:?}");

    let results: String = p
        .provider
        .requests_for("core")
        .last()
        .map(|r| serde_json::to_string(&r.messages).unwrap())
        .unwrap();
    assert!(
        results.contains("FAILED `fourth_item_is_refused`"),
        "{results}"
    );
    assert!(
        results.contains("PASSED `fourth_item_is_refused`"),
        "{results}"
    );
    // Of the files the steps left, none is in the patch.
    let diff = &report.patch.as_ref().unwrap().diff;
    let changed = diff.matches("diff --git").count();
    assert_eq!(changed, 2, "{diff}");

    let commands = runner.commands();
    let (kind, tree, fetch) = &commands[0];
    assert_eq!(
        (*kind, *tree),
        (StepRequestKind::Fetch, StepRequestTree::Base)
    );
    assert!(fetch.contains("cargo fetch"), "{fetch}");
    for command in [
        "rustfmt",
        "cargo fmt",
        "cargo clippy",
        "cargo test -- --exact",
        "cargo test --no-fail-fast",
        "lcov.info",
    ] {
        let asked = commands[1..].iter().filter(|(_, _, c)| c.contains(command));
        assert!(asked.count() > 0, "{command}: {commands:#?}");
    }
    assert!(
        commands[1..]
            .iter()
            .all(|(k, ..)| *k == StepRequestKind::Check)
    );
    assert!(!scratch.0.join("docker-called").exists());

    let pr: serde_json::Value = server.received_requests().await.unwrap()[0]
        .body_json()
        .unwrap();
    let body = pr["body"].as_str().unwrap();
    assert!(
        body.contains("90"),
        "the report of the step is read: {body}"
    );
    runner.end();
}

/// The job is cancelled while a step of its gate writes files: at that moment the change holds the
/// agent's files only.
#[tokio::test(flavor = "multi_thread")]
async fn a_job_stopped_in_the_middle_of_a_step_has_none_of_its_files() {
    if !tools_ready() {
        return;
    }
    let scratch = repo_with_bug();
    let cancel = CancellationToken::new();
    let status = Arc::new(Mutex::new(None));
    let during: During = {
        let (cancel, status) = (cancel.clone(), Arc::clone(&status));
        Box::new(move |step, state| {
            if !step.argv.iter().any(|a| a.contains("made-by-the-step")) {
                return;
            }
            assert!(state.join("work/made-by-the-step.rs").exists());
            let change = state.join("change");
            git(&change, &["add", "--intent-to-add", "--all"]);
            let out = Command::new("git")
                .arg("-C")
                .arg(change)
                .args(["diff", "--name-only"])
                .output()
                .unwrap();
            *status.lock().unwrap() = Some(String::from_utf8(out.stdout).unwrap());
            cancel.cancel();
            // The step is still running as far as the engine knows.
            thread::sleep(Duration::from_millis(500));
        })
    };
    let (mut config, runner) = config(&scratch, during);
    let writes = "echo x > made-by-the-step.rs; echo x >> src/lib.rs";
    let gate = config.repo.overrides["gate"].as_table_mut().unwrap();
    gate.insert("format".into(), vec!["sh", "-c", writes].into());
    let model = Scripted::new(vec![create_repro("t1"), fix("t2"), fixed_answer()], vec![]);
    let p = platform(config, model);

    let report = run(&p, &cancel).await;
    assert_eq!(report.reason.as_deref(), Some("cancelled"), "{report:?}");
    assert_eq!(
        status.lock().unwrap().as_deref(),
        Some("src/lib.rs\ntests/fourth_item.rs\n")
    );
    let last = runner.commands().pop().unwrap().2;
    assert!(
        last.contains("made-by-the-step"),
        "no step after it: {last}"
    );
    runner.end();
}

/// A cancel, not a fetch that failed.
#[tokio::test(flavor = "multi_thread")]
async fn a_job_cancelled_in_its_fetch_says_cancelled() {
    let scratch = repo_with_bug();
    let cancel = CancellationToken::new();
    let during: During = {
        let cancel = cancel.clone();
        Box::new(move |step, _| {
            assert_eq!(step.kind, StepRequestKind::Fetch);
            cancel.cancel();
            thread::sleep(Duration::from_millis(500));
        })
    };
    let (config, runner) = config(&scratch, during);
    let p = platform(config, Scripted::new(vec![], vec![]));
    let report = run(&p, &cancel).await;
    assert_eq!(report.reason.as_deref(), Some("cancelled"), "{report:?}");
    assert_eq!(runner.commands().len(), 1);
    runner.end();
}

#[tokio::test(flavor = "multi_thread")]
async fn a_repo_the_steps_cannot_run_stops_the_job() {
    let scratch = repo_with_bug();
    let (mut config, runner) = config(&scratch, Box::new(|_, _| {}));
    config.repo.sidecars = vec![
        toml::from_str("name = \"db\"\nimage = \"i\"\nuser = \"70:70\"\nready = [\"true\"]")
            .unwrap(),
    ];
    let p = platform(config, Scripted::new(vec![], vec![]));
    let report = run(&p, &CancellationToken::new()).await;
    let reason = report.reason.unwrap();
    assert!(reason.contains("a database next to them"), "{reason}");
    assert!(runner.commands().is_empty());
    assert!(p.provider.requests_for("core").is_empty());
    runner.end();
}
