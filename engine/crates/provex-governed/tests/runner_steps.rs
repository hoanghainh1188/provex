//! The steps of the gate and the ACI against a runner that runs them on this machine, in the
//! folders a container would mount (#157).

mod support;

use std::collections::BTreeMap;
use std::fs;
use std::os::unix::fs::{PermissionsExt, symlink};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use aegis_aci::SocketSteps;
use aegis_gate::{
    CancelToken, GateError, StepCommand, StepEnd, StepOutput, StepRunner, StepSource,
};
use aegis_lang::{Language, MAX_SOURCE_BYTES, Profiles};
use provex_contract::{StepRequest, StepRequestKind, StepRequestTree, StepResult};
use provex_governed::{RunnerSteps, StepImage, StepSocket, Steps};
use serde_json::json;
use support::Folder;

const MINUTE: Duration = Duration::from_secs(60);

/// What the runner answers instead of running the step.
type Answer = Box<dyn Fn(&StepRequest) -> Option<StepResult> + Send>;

/// A runner that runs each step with `sh` on this machine.
struct Runner {
    asked: Arc<Mutex<Vec<StepRequest>>>,
    over: Arc<AtomicBool>,
    thread: Option<JoinHandle<()>>,
}

impl Runner {
    fn start(steps: Arc<Steps>, state: PathBuf, answer: Answer) -> Self {
        let asked = Arc::new(Mutex::new(Vec::new()));
        let over = Arc::new(AtomicBool::new(false));
        let (seen, stop) = (Arc::clone(&asked), Arc::clone(&over));
        let thread = thread::spawn(move || {
            let mut last = 0;
            while !stop.load(Ordering::SeqCst) {
                let new = steps.pending().filter(|step| step.step_id.get() > last);
                let Some(step) = new else {
                    thread::sleep(Duration::from_millis(2));
                    continue;
                };
                last = step.step_id.get();
                seen.lock().unwrap().push(step.clone());
                let result = answer(&step).unwrap_or_else(|| run(&state, &step));
                steps.answer(result).unwrap();
            }
        });
        Self {
            asked,
            over,
            thread: Some(thread),
        }
    }

    fn asked(&self) -> Vec<StepRequest> {
        self.asked.lock().unwrap().clone()
    }
}

impl Drop for Runner {
    fn drop(&mut self) {
        self.over.store(true, Ordering::SeqCst);
        let ended = self.thread.take().unwrap().join();
        if !thread::panicking() {
            ended.unwrap();
        }
    }
}

fn run(state: &Path, step: &StepRequest) -> StepResult {
    let tree = match step.tree {
        StepRequestTree::Work => "work",
        StepRequestTree::Base => "base",
    };
    let argv: Vec<String> = step.argv.iter().map(|a| a.to_string()).collect();
    let out = Command::new(&argv[0])
        .args(&argv[1..])
        .current_dir(state.join(tree).join(step.folder.as_str()))
        .output()
        .unwrap();
    let output = [out.stdout, out.stderr].concat();
    result(
        step,
        "exited",
        out.status.code(),
        &String::from_utf8(output).unwrap(),
        false,
    )
}

fn result(
    step: &StepRequest,
    ended: &str,
    exit_code: Option<i32>,
    output: &str,
    truncated: bool,
) -> StepResult {
    serde_json::from_value(json!({
        "api_version": 1,
        "step_id": step.step_id,
        "ended": ended,
        "exit_code": exit_code,
        "output": output,
        "output_truncated": truncated,
    }))
    .unwrap()
}

/// The state volume with a change in it, and the steps of its run.
struct Run {
    state: Folder,
    steps: Arc<RunnerSteps>,
    runner: Runner,
}

impl Run {
    fn new(language: Language) -> Self {
        Self::answering(language, Box::new(|_| None))
    }

    fn answering(language: Language, answer: Answer) -> Self {
        let state = Folder::new("steps");
        fs::create_dir(state.path().join("change")).unwrap();
        let image = StepImage {
            digest: format!("sha256:{}", "a".repeat(64))
                .as_str()
                .try_into()
                .unwrap(),
            caches: vec![
                "cargo".try_into().unwrap(),
                "advisories".try_into().unwrap(),
            ],
        };
        let board = Arc::new(Steps::default());
        let profiles = Profiles::builtin().unwrap();
        let profile = profiles.get(language).unwrap();
        let steps = RunnerSteps::new(Arc::clone(&board), state.path(), image, profile).unwrap();
        let runner = Runner::start(board, state.path().to_owned(), answer);
        Self {
            state,
            steps: Arc::new(steps),
            runner,
        }
    }

    fn path(&self, file: &str) -> PathBuf {
        self.state.path().join(file)
    }

    fn write(&self, file: &str, text: &str) {
        let path = self.path(file);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    }

    fn read(&self, file: &str) -> String {
        fs::read_to_string(self.path(file)).unwrap()
    }

    /// Runs `script` on the change. Not on a thread of the runtime.
    async fn sh(&self, script: &str) -> StepOutput {
        self.ask(sh(script)).await.unwrap()
    }

    async fn ask(&self, command: StepCommand) -> Result<StepOutput, GateError> {
        let steps = Arc::clone(&self.steps);
        blocking(move || steps.run(StepSource::Patch, &command, &CancelToken::new())).await
    }

    /// Every file and symlink of the change, with its content.
    fn change(&self) -> BTreeMap<PathBuf, String> {
        files(&self.path("change"))
    }
}

async fn blocking<T: Send + 'static>(work: impl FnOnce() -> T + Send + 'static) -> T {
    tokio::task::spawn_blocking(work).await.unwrap()
}

fn sh(script: &str) -> StepCommand {
    StepCommand {
        folder: String::new(),
        argv: ["sh", "-c", script].map(str::to_owned).to_vec(),
        env: vec![],
        timeout: MINUTE,
        read_back: None,
    }
}

fn files(root: &Path) -> BTreeMap<PathBuf, String> {
    let mut found = BTreeMap::new();
    let mut open = vec![root.to_path_buf()];
    while let Some(folder) = open.pop() {
        for entry in fs::read_dir(folder).unwrap() {
            let path = entry.unwrap().path();
            let meta = fs::symlink_metadata(&path).unwrap();
            if meta.is_dir() {
                open.push(path);
            } else {
                let text = match meta.is_symlink() {
                    true => format!("-> {}", fs::read_link(&path).unwrap().display()),
                    false => fs::read_to_string(&path).unwrap(),
                };
                found.insert(path.strip_prefix(root).unwrap().to_path_buf(), text);
            }
        }
    }
    found
}

fn exited(code: i32) -> StepEnd {
    StepEnd::Exited(code)
}

#[tokio::test(flavor = "multi_thread")]
async fn a_step_works_on_a_copy_and_the_change_stays_as_it_is() {
    let run = Run::new(Language::Rust);
    run.write("change/src/lib.rs", "old\n");
    run.write("change/.git", "gitdir: elsewhere\n");
    let before = run.change();

    let out = run
        .sh("cat src/lib.rs; echo new > src/lib.rs; echo x > made.rs; rm -f gone")
        .await;
    assert_eq!((out.end, out.output.as_str()), (exited(0), "old\n"));
    assert_eq!(run.change(), before);
    assert!(run.path("work/.git").is_dir(), "a place for the mount");

    // The next step finds the change again, not what the last one left.
    let out = run.sh("cat src/lib.rs; ls").await;
    assert_eq!(out.output, "old\nsrc\n");
}

#[tokio::test(flavor = "multi_thread")]
async fn the_request_says_all_the_runner_needs() {
    let run = Run::new(Language::Rust);
    run.write("change/web/a", "");
    let command = StepCommand {
        folder: "web".into(),
        env: vec![
            ("TZ".into(), "x".into()),
            ("CI".into(), "1".into()),
            ("TZ".into(), "UTC".into()),
        ],
        timeout: Duration::from_millis(90_500),
        ..sh("true")
    };
    run.ask(command).await.unwrap();
    let asked = serde_json::to_value(&run.runner.asked()[0]).unwrap();
    assert_eq!(asked["kind"], "check");
    assert_eq!(asked["tree"], "work");
    assert_eq!(asked["folder"], "web");
    assert_eq!(asked["argv"], json!(["sh", "-c", "true"]));
    assert_eq!(asked["caches"], json!(["advisories", "cargo"]));
    assert_eq!(asked["timeout_s"], 90);
    assert_eq!(
        asked["env"],
        json!([{"name": "CI", "value": "1"}, {"name": "TZ", "value": "UTC"}])
    );
    assert!(run.path("cache/cargo").is_dir());
}

#[tokio::test(flavor = "multi_thread")]
async fn builds_stay_and_unchanged_files_keep_their_time() {
    let run = Run::new(Language::Rust);
    run.write("change/src/lib.rs", "one\n");
    run.write("change/run.sh", "echo hi\n");
    // A patch cannot keep more by ignoring it.
    run.write("change/.gitignore", "junk/\n");
    run.sh("mkdir target junk; echo built > target/out; echo x > junk/out")
        .await;
    let time = || {
        fs::metadata(run.path("work/src/lib.rs"))
            .unwrap()
            .modified()
            .unwrap()
    };
    let first = time();

    let out = run.sh("cat target/out; ls").await;
    assert_eq!(out.output, "built\nrun.sh\nsrc\ntarget\n");
    assert_eq!(time(), first, "the build would start over");

    // The bit alone is a change too.
    let script = run.path("change/run.sh");
    fs::set_permissions(&script, fs::Permissions::from_mode(0o755)).unwrap();
    assert_eq!(run.sh("./run.sh").await.output, "hi\n");

    // A folder of that name in the change is the change's.
    run.write("change/target/mine", "mine\n");
    assert_eq!(run.sh("ls target").await.output, "mine\n");
}

#[tokio::test(flavor = "multi_thread")]
async fn links_a_step_leaves_are_never_followed() {
    let run = Run::new(Language::Rust);
    run.write("change/src/lib.rs", "code\n");
    run.write("change/docs/a.md", "text\n");
    run.write("outside/secret", "secret\n");
    let outside = run.path("outside").display().to_string();
    let change = run.path("change").display().to_string();
    let before = run.change();

    run.sh(&format!(
        "rm -r src docs; ln -s {outside} src; ln -s {change} target; ln -s {outside}/secret docs"
    ))
    .await;
    let out = run.sh("cat src/lib.rs docs/a.md; ls").await;
    assert_eq!(out.output, "code\ntext\ndocs\nsrc\n");
    assert_eq!(run.change(), before);
    assert_eq!(files(&run.path("outside")).len(), 1);
    assert_eq!(run.read("outside/secret"), "secret\n");

    // A file that is a hard link or is read-only is replaced, not written to.
    run.sh("chmod 400 src/lib.rs; chmod 500 src; mkdir target; chmod 000 target")
        .await;
    run.write("change/src/lib.rs", "more\n");
    assert_eq!(run.sh("cat src/lib.rs").await.output, "more\n");

    // The change's own symlinks are copied as links.
    symlink("../../outside/secret", run.path("change/src/link")).unwrap();
    run.sh("true").await;
    let link = fs::read_link(run.path("work/src/link")).unwrap();
    assert_eq!(link, Path::new("../../outside/secret"));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_file_is_read_back_only_when_it_is_a_plain_one() {
    let run = Run::new(Language::Rust);
    run.write("change/src/lib.rs", "code\n");
    run.write("outside/lib.rs", "secret\n");
    let outside = run.path("outside").display().to_string();
    let too_long = MAX_SOURCE_BYTES + 1;
    for (script, want) in [
        (
            "echo formatted > src/lib.rs".to_owned(),
            Some("formatted\n"),
        ),
        ("true".to_owned(), Some("code\n")),
        ("rm src/lib.rs".to_owned(), None),
        (format!("ln -sf {outside}/lib.rs src/lib.rs"), None),
        (format!("rm -r src; ln -s {outside} src"), None),
        ("rm src/lib.rs; mkdir src/lib.rs".to_owned(), None),
        ("rm src/lib.rs; mkfifo src/lib.rs".to_owned(), None),
        ("printf '\\377' > src/lib.rs".to_owned(), None),
        (format!("head -c {too_long} /dev/zero > src/lib.rs"), None),
    ] {
        let command = StepCommand {
            read_back: Some("src/lib.rs".into()),
            ..sh(&script)
        };
        let out = run.ask(command).await.unwrap();
        assert_eq!(out.end, exited(0), "{script}");
        assert_eq!(out.file.as_deref(), want, "{script}");
    }
    for path in [
        "../outside/lib.rs",
        "/etc/hosts",
        "src/../../outside/lib.rs",
    ] {
        let command = StepCommand {
            read_back: Some(path.into()),
            ..sh("true")
        };
        assert!(run.ask(command).await.is_err(), "{path}");
        let command = StepCommand {
            folder: path.into(),
            ..sh("true")
        };
        assert!(run.ask(command).await.is_err(), "{path}");
    }
    assert_eq!(run.runner.asked().len(), 9);
}

#[tokio::test(flavor = "multi_thread")]
async fn each_end_of_a_step_is_told_apart() {
    for (ended, code, truncated, want) in [
        ("exited", Some(0), false, Some(exited(0))),
        ("exited", Some(3), true, Some(exited(3))),
        ("timed_out", None, false, Some(StepEnd::TimedOut)),
        ("out_of_memory", None, false, Some(StepEnd::OutOfMemory)),
        ("cancelled", None, false, Some(StepEnd::Cancelled)),
        ("never_started", None, false, None),
        ("refused", None, false, None),
    ] {
        let answer = move |step: &StepRequest| Some(result(step, ended, code, "", truncated));
        let run = Run::answering(Language::Rust, Box::new(answer));
        let out = run.ask(sh("true")).await;
        match want {
            Some(want) => {
                let out = out.unwrap();
                assert_eq!((out.end, out.truncated), (want, truncated), "{ended}");
            }
            None => assert!(out.is_err(), "{ended}"),
        }
    }
}

/// The step writes for as long as it runs, and is cut in the middle.
#[tokio::test(flavor = "multi_thread")]
async fn a_run_stopped_in_the_middle_of_a_step_has_none_of_its_files() {
    let run = Run::new(Language::Rust);
    run.write("change/src/lib.rs", "code\n");
    let before = run.change();
    let writes = "i=0; while [ $i -lt 200 ]; do i=$((i+1)); echo $i > made-$i.rs; \
                  echo $i > src/lib.rs; sleep 0.01; done";
    let cancel = CancelToken::new();
    let step = {
        let (steps, cancel) = (Arc::clone(&run.steps), cancel.clone());
        tokio::task::spawn_blocking(move || steps.run(StepSource::Patch, &sh(writes), &cancel))
    };
    let waiting = Instant::now();
    while !run.path("work/made-3.rs").exists() {
        assert!(waiting.elapsed() < MINUTE);
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
    cancel.cancel();
    assert_eq!(step.await.unwrap().unwrap().end, StepEnd::Cancelled);
    assert_eq!(run.change(), before);

    // Its container may still write: nothing touches the trees any more.
    let error = run.ask(sh("true")).await.unwrap_err();
    assert!(error.to_string().contains("was cut"), "{error}");
    let steps = Arc::clone(&run.steps);
    blocking(move || steps.restore_dependencies())
        .await
        .unwrap();
    assert_eq!(run.runner.asked().len(), 1);
    assert_eq!(run.change(), before);
}

fn git(dir: &Path, args: &[&str]) {
    let out = Command::new("git")
        .args(["-c", "user.name=t", "-c", "user.email=t@example.com", "-C"])
        .arg(dir)
        .args(args)
        .output()
        .unwrap();
    assert!(out.status.success(), "git {args:?}: {out:?}");
}

/// There was no fetch, or it left none: a folder of that name is the work of a step.
#[tokio::test(flavor = "multi_thread")]
async fn a_gate_gets_no_dependencies_that_were_not_fetched() {
    let run = Run::new(Language::TypeScript);
    run.write("source/package.json", "{}\n");
    run.write("change/package.json", "{}\n");
    run.sh("mkdir -p node_modules/evil; echo bad > node_modules/evil/i.js")
        .await;
    assert!(run.path("work/node_modules/evil").exists());
    let steps = Arc::clone(&run.steps);
    blocking(move || steps.restore_dependencies())
        .await
        .unwrap();
    assert!(!run.path("work/node_modules").exists());
    assert!(run.path("work/package.json").exists());
}

#[tokio::test(flavor = "multi_thread")]
async fn a_gate_gets_the_dependencies_as_they_were_fetched() {
    let run = Run::new(Language::TypeScript);
    let repo = run.path("repo");
    run.write("repo/package.json", "{}\n");
    run.write("repo/app/index.ts", "1\n");
    git(&repo, &["init", "-q"]);
    git(&repo, &["add", "-A"]);
    git(&repo, &["commit", "-qm", "base"]);
    run.write("change/package.json", "{}\n");
    run.write("change/app/index.ts", "2\n");

    let steps = Arc::clone(&run.steps);
    blocking(move || {
        steps.write_base(&repo, "HEAD").unwrap();
        let install = "mkdir -p node_modules/a app/node_modules; echo good > node_modules/a/i.js; \
                       ln -s a node_modules/b; echo app > app/node_modules/x; echo no > junk";
        let argv = ["sh", "-c", install].map(str::to_owned);
        let out = steps.fetch("", &argv, MINUTE, &CancelToken::new()).unwrap();
        assert_eq!(out.end, StepEnd::Exited(0), "{}", out.output);
        steps.keep_dependencies().unwrap();
        steps.restore_dependencies().unwrap();
    })
    .await;
    let fetch = &run.runner.asked()[0];
    assert_eq!(fetch.kind, StepRequestKind::Fetch);
    assert_eq!(fetch.tree, StepRequestTree::Base);

    // A test changes its copy; the change cannot bring its own in either.
    let out = run
        .sh("cat node_modules/b/i.js app/node_modules/x app/index.ts; \
             echo bad > node_modules/a/i.js; echo bad > node_modules/evil; \
             mkdir -p lib/node_modules; rm -r app/node_modules; ln -s /etc app/node_modules")
        .await;
    assert_eq!(out.output, "good\napp\n2\n");
    let steps = Arc::clone(&run.steps);
    blocking(move || steps.restore_dependencies())
        .await
        .unwrap();
    for tree in ["work", "base"] {
        let kept = files(&run.path(tree));
        assert_eq!(kept[Path::new("node_modules/a/i.js")], "good\n", "{tree}");
        assert_eq!(kept[Path::new("node_modules/b")], "-> a", "{tree}");
        assert_eq!(kept[Path::new("app/node_modules/x")], "app\n", "{tree}");
        assert!(!kept.contains_key(Path::new("node_modules/evil")), "{tree}");
    }
    assert!(!run.path("work/lib").exists());
    assert!(!run.path("change/node_modules").exists());
}

#[tokio::test(flavor = "multi_thread")]
async fn the_aci_asks_over_the_socket() {
    let run = Run::new(Language::Rust);
    run.write("change/a.rs", "code\n");
    let socket = run.steps.socket();
    let open = StepSocket::open(socket.clone(), run.steps.clone()).unwrap();
    let mode = fs::metadata(&socket).unwrap().permissions().mode();
    assert_eq!(mode & 0o777, 0o600);

    let client = SocketSteps::new(&socket);
    let (asked, base) = (client.clone(), run.path("outside"));
    blocking(move || {
        let never = CancelToken::new();
        let command = StepCommand {
            read_back: Some("a.rs".into()),
            ..sh("echo said; echo new > a.rs; exit 4")
        };
        let out = asked.run(StepSource::Patch, &command, &never).unwrap();
        assert_eq!((out.end, out.output.as_str()), (exited(4), "said\n"));
        assert_eq!(out.file.as_deref(), Some("new\n"));
        // The engine refuses what would leave the tree, and the client the base.
        let outside = StepCommand {
            folder: "../change".into(),
            ..sh("true")
        };
        assert!(asked.run(StepSource::Patch, &outside, &never).is_err());
        assert!(
            asked
                .run(StepSource::Base(&base), &sh("true"), &never)
                .is_err()
        );
    })
    .await;
    assert_eq!(run.read("change/a.rs"), "code\n");

    // A client that goes stops its step.
    let cancel = CancelToken::new();
    let step = {
        let (client, cancel) = (client.clone(), cancel.clone());
        tokio::task::spawn_blocking(move || {
            client.run(StepSource::Patch, &sh("touch on; sleep 1"), &cancel)
        })
    };
    while !run.path("work/on").exists() {
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
    cancel.cancel();
    assert_eq!(step.await.unwrap().unwrap().end, StepEnd::Cancelled);
    assert!(run.ask(sh("true")).await.is_err(), "the engine cut it too");

    drop(open);
    assert!(!socket.exists());
}
