//! A whole governed run (#119, ADR-C05 D5): from a signed envelope over the Engine API to the
//! change in `/state/change`. The engine is the real one. The test plays the two others: the
//! runner, which polls, runs each step on this machine and posts its result; and LiteLLM, which
//! answers with a script.

use std::collections::VecDeque;
use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use aegis_lifecycle::{GovernedFolders, run_governed_job};
use aegis_provider::ContentBlock;
use provex_contract::{parse_poll_response, parse_run_result, timestamp_at};
use provex_governed::{ServeConfig, ServeError, Served, SessionKey, StepImages, serve};
use serde_json::{Value, json};
use tokio::net::TcpListener;
use tokio::task::JoinHandle;
use wiremock::{Mock, MockServer, Request, Respond, ResponseTemplate, matchers::any};

use crate::common::{Scratch, aci_bin, git, repo_with_bug, tools_ready};
use crate::lifecycle::{call, create_repro, fix, fixed_answer, searches};
use crate::run_events::contracts::{Signer, an_enforceable_contract, canonical, sha256_hex};

const KEY: &str = "0123456789abcdef0123456789abcdef";
const HAIKU: &str = "jp.anthropic.claude-haiku-5-5";
const SONNET: &str = "jp.anthropic.claude-sonnet-5-5";
const SOON: Duration = Duration::from_secs(300);
/// What each answer of the model says it used, in tokens.
const INPUT: u64 = 1_000;
const OUTPUT: u64 = 100;

/// LiteLLM: Core says `turns` in order, Light the same each time.
struct Gateway(Mutex<VecDeque<Vec<ContentBlock>>>);

impl Respond for Gateway {
    fn respond(&self, request: &Request) -> ResponseTemplate {
        let body: Value = request.body_json().expect("JSON");
        let content = if body["model"] == HAIKU {
            vec![ContentBlock::text("The gate failed; see the named files.")]
        } else {
            let next = self.0.lock().expect("turns").pop_front();
            next.unwrap_or_else(|| vec![ContentBlock::text("no more turns")])
        };
        let is_call = matches!(content[0], ContentBlock::ToolUse { .. });
        ResponseTemplate::new(200).set_body_json(json!({
            "id": "msg_1", "type": "message", "role": "assistant", "model": body["model"],
            "content": content,
            "stop_reason": if is_call { "tool_use" } else { "end_turn" },
            "usage": {"input_tokens": INPUT, "output_tokens": OUTPUT}
        }))
    }
}

struct Run {
    scratch: Scratch,
    gateway: MockServer,
    address: SocketAddr,
    served: JoinHandle<Result<Served, ServeError>>,
    http: reqwest::Client,
}

/// How the run ended, as the runner saw it.
struct Ended {
    events: Vec<Value>,
    result: Value,
    /// The command and folder of each step.
    steps: Vec<(String, String)>,
    progress: Value,
}

impl Ended {
    fn types(&self) -> Vec<&str> {
        let types = self
            .events
            .iter()
            .map(|e| e["type"].as_str().expect("type"));
        types.collect()
    }

    fn last(&self) -> &Value {
        self.events.last().expect("an event")
    }

    /// The results of the gate step `name`, one per attempt.
    fn gate(&self, name: &str) -> Vec<&str> {
        let steps = self.events.iter().map(|e| &e["payload"]);
        steps
            .filter(|p| p["step"] == name)
            .map(|p| p["result"].as_str().expect("result"))
            .collect()
    }
}

/// The contract for the repo of `scratch`, before its test changes it.
fn contract_for(scratch: &Scratch) -> Value {
    let mut contract = an_enforceable_contract();
    contract["base_sha"] = json!(head(&scratch.0.join("clone")));
    contract["planned_files"] = json!(["src/lib.rs", "tests/*.rs"]);
    contract
}

fn head(repo: &Path) -> String {
    output(repo, &["rev-parse", "HEAD"])
}

fn output(repo: &Path, args: &[&str]) -> String {
    let out = Command::new("git")
        .arg("-C")
        .arg(repo)
        .args(args)
        .output()
        .expect("git");
    String::from_utf8(out.stdout)
        .expect("UTF-8")
        .trim()
        .to_owned()
}

fn step_images() -> StepImages {
    let caches = json!({"git": "/usr/local/cargo/git", "registry": "/usr/local/cargo/registry"});
    let image = json!({"name": "step-rust", "caches": caches, "writable": []});
    let list = json!({"version": 1, "images": {format!("sha256:{}", "a".repeat(64)): image}});
    StepImages::from_json(list.to_string().as_bytes()).expect("step images")
}

impl Run {
    /// Starts the engine and sends it the contract.
    async fn start(scratch: Scratch, mut contract: Value, turns: Vec<Vec<ContentBlock>>) -> Self {
        let gateway = MockServer::start().await;
        Mock::given(any())
            .respond_with(Gateway(Mutex::new(turns.into())))
            .mount(&gateway)
            .await;
        let workspace = scratch.0.join("clone");
        // A push would be seen there.
        let remote = scratch.0.join("fork.git").display().to_string();
        git(&workspace, &["remote", "add", "origin", &remote]);
        let state = scratch.0.join("volume");
        std::fs::create_dir(&state).expect("state");
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("port");
        let address = listener.local_addr().expect("address");
        let config = ServeConfig {
            session_key: SessionKey::parse(KEY).expect("key"),
            workspace: workspace.clone(),
            state: state.clone(),
            step_images: step_images(),
        };
        let folders = GovernedFolders {
            workspace,
            state,
            aci_bin: Some(aci_bin().to_owned()),
        };
        let served = tokio::spawn(serve(listener, config, |job| async {
            run_governed_job(job, folders).await.unwrap_or_else(|e| {
                eprintln!("the job broke: {e}");
                None
            })
        }));
        let run = Self {
            address,
            served,
            http: reqwest::Client::new(),
            scratch,
            gateway,
        };
        let model_gateway = run.gateway.address().to_string();
        contract["egress_allowlist"] = json!([model_gateway]);
        let started = run.post("/v1/start", start(contract, &model_gateway)).await;
        assert!(started.status().is_success(), "{}", started.status());
        run
    }

    async fn post(&self, path: &str, body: Value) -> reqwest::Response {
        let request = self.http.post(format!("http://{}{path}", self.address));
        let request = request.header("x-session-api-key", KEY).json(&body);
        request.send().await.expect("an answer")
    }

    /// Polls, runs the steps, and takes the result, as the runner does.
    async fn finish(&mut self) -> Ended {
        let (mut events, mut steps) = (vec![], vec![]);
        let mut last_step = 0;
        let state = self.scratch.0.join("volume");
        let begun = tokio::time::Instant::now();
        let progress = loop {
            assert!(begun.elapsed() < SOON, "{events:#?}");
            let poll = json!({"api_version": 1, "last_seq": events.len()});
            let answer = self
                .post("/v1/poll", poll)
                .await
                .bytes()
                .await
                .expect("body");
            parse_poll_response(&answer).expect("a poll response of the contract");
            let polled: Value = serde_json::from_slice(&answer).expect("JSON");
            events.extend(polled["events"].as_array().expect("events").clone());
            if polled["state"] == "finished" && polled["events"] == json!([]) {
                break polled["progress"].clone();
            }
            let step = &polled["step"];
            if let Some(id) = step["step_id"].as_u64().filter(|id| *id > last_step) {
                last_step = id;
                let (result, command) = run_step(step.clone(), state.clone()).await;
                steps.push((command, step["folder"].as_str().expect("folder").to_owned()));
                let posted = self.post("/v1/step-result", result).await;
                assert!(posted.status().is_success(), "{}", posted.status());
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        };
        let result = self.http.get(format!("http://{}/v1/result", self.address));
        let result = result.header("x-session-api-key", KEY).send().await;
        let result = result.expect("sent").bytes().await.expect("body");
        parse_run_result(&result).expect("a run result of the contract");
        let served = tokio::time::timeout(SOON, &mut self.served).await;
        let served = served.expect("in time").expect("joined").expect("no error");
        assert_eq!(served, Served::Done);
        Ended {
            events,
            result: serde_json::from_slice(&result).expect("JSON"),
            steps,
            progress,
        }
    }

    /// The bodies of the calls of `model`, and that the gateway got no other kind of call.
    async fn calls_of(&self, model: &str) -> Vec<Value> {
        let requests = self.gateway.received_requests().await.expect("recorded");
        for r in &requests {
            assert_eq!((r.method.as_str(), r.url.path()), ("POST", "/v1/messages"));
            assert_eq!(r.headers["x-api-key"], "sk-fixture-not-a-key");
        }
        let bodies = requests.iter().map(|r| r.body_json().expect("JSON"));
        bodies.filter(|b: &Value| b["model"] == model).collect()
    }

    fn change(&self) -> PathBuf {
        self.scratch.0.join("volume/change")
    }

    /// The files of the change, as the runner would read them.
    fn changed(&self) -> Vec<String> {
        let status = ["status", "--porcelain", "--untracked-files=all"];
        let mut files: Vec<String> = output(&self.change(), &status)
            .lines()
            .filter_map(|line| line.split_whitespace().last().map(str::to_owned))
            .collect();
        files.sort();
        files
    }

    /// Nothing left the engine: no branch in the clone, no ref on its remote.
    fn pushed_nothing(&self) {
        let refs = ["for-each-ref", "--format=%(refname)"];
        assert_eq!(output(&self.scratch.0.join("fork.git"), &refs), "");
        let branches = ["for-each-ref", "--format=%(refname)", "refs/heads"];
        assert_eq!(
            output(&self.scratch.0.join("clone"), &branches),
            "refs/heads/main"
        );
    }
}

/// `start` with the contract signed, valid now.
fn start(mut contract: Value, model_gateway: &str) -> Value {
    let now = SystemTime::now().duration_since(UNIX_EPOCH).expect("clock");
    let now = i64::try_from(now.as_millis()).expect("clock");
    for (field, at) in [("issued_at", now - 60_000), ("expires_at", now + 3_600_000)] {
        contract[field] = json!(timestamp_at(at).expect("time"));
    }
    let signer = Signer::new();
    json!({
        "api_version": 1,
        "run_id": contract["run_id"],
        "tenant_id": contract["tenant_id"],
        "correlation_id": contract["correlation_id"],
        "envelope": String::from_utf8(signer.envelope(&contract)).expect("UTF-8"),
        "public_keys": [{"version": 1, "key": signer.public_key()}],
        "virtual_key": "sk-fixture-not-a-key",
        "model_gateway": model_gateway,
        "task": {
            // Words that would be a feature or a diagnosis, were a model asked.
            "spec": {"text": "New feature: a cart must refuse a fourth item.", "truncated": false},
            "plan": {"text": "Compare with >= in add.", "truncated": true},
            "feedback": null
        },
    })
}

/// The step on this machine, in the folder its container would mount, and its command.
async fn run_step(step: Value, state: PathBuf) -> (Value, String) {
    let argv: Vec<String> = serde_json::from_value(step["argv"].clone()).expect("argv");
    let command = argv.join(" ");
    let tree = state.join(step["tree"].as_str().expect("tree"));
    let folder = tree.join(step["folder"].as_str().expect("folder"));
    let (code, output) = tokio::task::spawn_blocking(move || {
        // Not on every machine: its report as it would be.
        if argv.get(1).is_some_and(|a| a == "llvm-cov") {
            let report = "TN:\nSF:src/lib.rs\nDA:1,1\nLF:10\nLH:9\nend_of_record\n";
            std::fs::write(folder.join("lcov.info"), report).expect("report");
            return (Some(0), vec![]);
        }
        let mut ran = Command::new(&argv[0]);
        let ran = ran.args(&argv[1..]).current_dir(&folder);
        let out = ran.output().expect("the step ran");
        (out.status.code(), [out.stdout, out.stderr].concat())
    })
    .await
    .expect("joined");
    let result = json!({
        "api_version": 1,
        "step_id": step["step_id"],
        "ended": "exited",
        "exit_code": code,
        "output": String::from_utf8_lossy(&output),
        "output_truncated": false,
    });
    (result, command)
}

fn tool_names(call: &Value) -> Vec<&str> {
    let tools = call["tools"].as_array().expect("tools").iter();
    let mut names: Vec<&str> = tools.map(|t| t["name"].as_str().expect("name")).collect();
    names.sort_unstable();
    names
}

#[tokio::test(flavor = "multi_thread")]
async fn a_signed_contract_becomes_a_fix_the_runner_can_read() {
    if !tools_ready() {
        return;
    }
    let scratch = repo_with_bug();
    let contract = contract_for(&scratch);
    let turns = vec![
        create_repro("t1"),
        call("t2", "run_tests", json!({"test": "fourth_item_is_refused"})),
        fix("t3"),
        call("t4", "run_tests", json!({"test": "fourth_item_is_refused"})),
        fixed_answer(),
    ];
    let mut run = Run::start(scratch, contract, turns).await;
    let ended = run.finish().await;

    assert_eq!(
        ended.last()["type"],
        "agent_finished",
        "{:#?}",
        ended.events
    );
    assert_eq!(ended.types()[..2], ["contract_accepted", "engine_started"]);
    assert_eq!(ended.gate("repro_test"), ["pass"]);
    assert_eq!(ended.gate("scope"), ["pass"]);
    assert_eq!(ended.result["outcome"], "succeeded");
    let report = ended.result["report"]["text"].as_str().expect("a report");
    assert!(report.contains("a fourth item was accepted"), "{report}");
    assert!(report.contains("fourth_item_is_refused"), "{report}");

    // The change is still there, and went nowhere else.
    assert_eq!(run.changed(), ["src/lib.rs", "tests/fourth_item.rs"]);
    run.pushed_nothing();

    // Core alone worked: nobody was asked what kind of work it is.
    let calls = run.calls_of(SONNET).await;
    assert_eq!(calls.len(), 5);
    assert!(run.calls_of(HAIKU).await.is_empty());
    assert_eq!(
        tool_names(&calls[0]),
        [
            "create_file",
            "delete_file",
            "edit",
            "find_file",
            "goto",
            "open",
            "run_tests",
            "scroll_down",
            "scroll_up",
            "search_symbol",
            "search_text"
        ]
    );
    let first = calls[0]["messages"][0].to_string();
    assert!(first.contains("<task-spec>"), "{first}");
    assert!(first.contains("approved plan was cut here"), "{first}");
    assert!(first.contains("- `tests/*.rs`"), "{first}");
    let results = calls.last().expect("a call")["messages"].to_string();
    assert!(
        results.contains("FAILED `fourth_item_is_refused`"),
        "{results}"
    );
    assert!(
        results.contains("PASSED `fourth_item_is_refused`"),
        "{results}"
    );

    assert_eq!(ended.progress["model_calls"], 5);
    assert_eq!(ended.progress["tool_calls"], 4);
    // Those the gate ran, not those it skipped.
    let ran = |e: &&Value| matches!(e["payload"]["result"].as_str(), Some("pass" | "fail"));
    let steps = ended.events.iter().filter(ran).count();
    assert!(steps >= 5, "{:#?}", ended.events);
    assert_eq!(ended.progress["gate_steps"], steps);
    // 5 calls · (1000·$2 + 100·$10) / 1M = $0.015, and 10% for `jp.`.
    assert_eq!(ended.last()["payload"]["cost_usd"], "0.0165");
}

/// The gate names the file, and the agent can still undo it.
#[tokio::test(flavor = "multi_thread")]
async fn a_change_outside_the_plan_fails_the_gate_until_it_is_undone() {
    if !tools_ready() {
        return;
    }
    let scratch = repo_with_bug();
    let contract = contract_for(&scratch);
    let turns = vec![
        create_repro("t1"),
        fix("t2"),
        call(
            "t3",
            "create_file",
            json!({"file": "src/extra.rs", "content": "// x\n"}),
        ),
        fixed_answer(),
        call("t4", "delete_file", json!({"file": "src/extra.rs"})),
        fixed_answer(),
    ];
    let mut run = Run::start(scratch, contract, turns).await;
    let ended = run.finish().await;
    assert_eq!(ended.gate("scope"), ["fail", "pass"], "{:#?}", ended.events);
    assert_eq!(ended.last()["type"], "agent_finished");
    assert_eq!(run.changed(), ["src/lib.rs", "tests/fourth_item.rs"]);
    let told = run.calls_of(HAIKU).await;
    assert!(told[0].to_string().contains("src/extra.rs"), "{told:?}");
}

/// The agent hides the file from git, and never undoes it: the run does not
/// succeed, and its report does not say that it did.
#[tokio::test(flavor = "multi_thread")]
async fn a_hidden_change_fails_the_gate_and_the_report_says_so() {
    if !tools_ready() {
        return;
    }
    let scratch = repo_with_bug();
    let mut contract = contract_for(&scratch);
    contract["max_iterations"] = json!(6);
    let hide = json!({"file": "src/.gitignore", "content": "*\n!lib.rs\n"});
    let turns = vec![
        create_repro("t1"),
        fix("t2"),
        call("t3", "create_file", hide),
        fixed_answer(),
    ];
    let mut run = Run::start(scratch, contract, turns).await;
    let ended = run.finish().await;
    assert_eq!(ended.gate("scope")[0], "fail", "{:#?}", ended.events);
    assert_ne!(ended.result["outcome"], "succeeded");
    let report = ended.result["report"]["text"].as_str().expect("a report");
    assert!(report.starts_with("This change did not pass"), "{report}");
}

/// Every command runs in `repo_path`, and the plan's files are from the root of the repo.
#[tokio::test(flavor = "multi_thread")]
async fn the_work_is_done_in_the_folder_of_the_contract() {
    if !tools_ready() {
        return;
    }
    let scratch = repo_with_bug();
    let clone = scratch.0.join("clone");
    std::fs::create_dir_all(clone.join("apps/cart")).expect("folder");
    for file in ["Cargo.toml", "Cargo.lock", "src", ".gitignore"] {
        git(&clone, &["mv", file, "apps/cart/"]);
    }
    let who = ["-c", "user.name=t", "-c", "user.email=t@example.com"];
    git(&clone, &[&who[..], &["commit", "-qm", "move"]].concat());
    let mut contract = contract_for(&scratch);
    contract["repo_path"] = json!("apps/cart");
    contract["planned_files"] = json!(["apps/cart/src/lib.rs", "apps/cart/tests/*.rs"]);
    let moved = |turn: Vec<ContentBlock>| -> Vec<ContentBlock> {
        let text = serde_json::to_string(&turn).expect("JSON");
        let text = text.replace("src/lib.rs", "apps/cart/src/lib.rs");
        let text = text.replace("tests/fourth", "apps/cart/tests/fourth");
        serde_json::from_str(&text).expect("a turn")
    };
    let turns = vec![create_repro("t1"), fix("t2"), fixed_answer()];
    let turns = turns.into_iter().map(moved).collect();
    let mut run = Run::start(scratch, contract, turns).await;
    let ended = run.finish().await;
    assert_eq!(
        ended.last()["type"],
        "agent_finished",
        "{:#?}",
        ended.events
    );
    assert!(
        ended.steps.iter().all(|(_, folder)| folder == "apps/cart"),
        "{:?}",
        ended.steps
    );
    assert!(
        ended.steps[0].0.contains("cargo fetch"),
        "{:?}",
        ended.steps
    );
    assert_eq!(
        run.changed(),
        ["apps/cart/src/lib.rs", "apps/cart/tests/fourth_item.rs"]
    );
}

/// The signed limits are those of the running job; what it had changed stays.
#[tokio::test(flavor = "multi_thread")]
async fn the_limits_of_the_contract_stop_the_job_and_the_change_stays() {
    let scratch = repo_with_bug();
    let mut contract = contract_for(&scratch);
    contract["max_iterations"] = json!(3);
    let mut turns = vec![create_repro("t0")];
    turns.extend(searches(&["a", "b", "c", "d", "e"]));
    let mut run = Run::start(scratch, contract, turns).await;
    let ended = run.finish().await;
    assert_eq!(ended.last()["type"], "agent_stopped", "{:#?}", ended.events);
    assert_eq!(ended.last()["payload"]["reason"], "iterations");
    assert_eq!(ended.result["report"], Value::Null);
    assert_eq!(run.calls_of(SONNET).await.len(), 3);
    assert_eq!(run.changed(), ["tests/fourth_item.rs"]);
}

/// Nothing is asked of a model, and the run says it failed.
#[tokio::test(flavor = "multi_thread")]
async fn a_job_that_cannot_start_calls_no_model() {
    let other_base = |c: &mut Value| c["base_sha"] = json!("a".repeat(40));
    let no_price = |c: &mut Value| {
        c["agent"]["fingerprint_components"]["model_ref"] = json!("jp.anthropic.claude-new-9");
        c["allowed_models"] = json!([HAIKU, "jp.anthropic.claude-new-9"]);
        let parts = canonical(&c["agent"]["fingerprint_components"]);
        c["agent"]["fingerprint"] = json!(sha256_hex(&parts));
    };
    for change in [&other_base as &dyn Fn(&mut Value), &no_price] {
        let scratch = repo_with_bug();
        let mut contract = contract_for(&scratch);
        change(&mut contract);
        let mut run = Run::start(scratch, contract, vec![]).await;
        let ended = run.finish().await;
        assert_eq!(ended.types()[0], "contract_accepted", "{:#?}", ended.events);
        assert_eq!(ended.last()["type"], "agent_failed", "{:#?}", ended.events);
        assert_eq!(ended.last()["payload"]["reason"], "engine_error");
        assert!(
            run.gateway
                .received_requests()
                .await
                .expect("recorded")
                .is_empty()
        );
        assert!(ended.steps.is_empty());
    }
}
