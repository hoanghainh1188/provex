//! ADR-C05 D3: the Engine API as the runner sees it, over TCP.

use std::net::SocketAddr;
use std::num::NonZeroU64;
use std::path::PathBuf;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use aegis_ledger::{JobEnd, JobEvent, JobObserver, JobTotals};
use provex_contract::{
    EngineApiBody, StepId, StepRequest, StepResult, TextBlock, parse_poll_response,
    parse_run_result, timestamp_at,
};
use provex_governed::{Job, ServeConfig, ServeError, Served, SessionKey, StepImages, Steps, serve};
use serde_json::{Value, json};
use support::{Folder, Signer, an_enforceable_contract};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::task::JoinHandle;
use tokio::time::{Instant, sleep, timeout};

mod support;

const KEY: &str = "fixture-session-key_0123456789-abcdef";
const SOON: Duration = Duration::from_secs(20);

/// An engine that serves, with a Rust crate in its workspace.
struct Engine {
    folder: Folder,
    address: SocketAddr,
    served: JoinHandle<Result<Served, ServeError>>,
}

/// An image for Rust, and for no other language.
fn step_images() -> StepImages {
    let caches = json!({"git": "/usr/local/cargo/git", "registry": "/usr/local/cargo/registry"});
    let image = json!({"name": "step-rust", "caches": caches, "writable": []});
    let list = json!({"version": 1, "images": {format!("sha256:{}", "a".repeat(64)): image}});
    StepImages::from_json(list.to_string().as_bytes()).expect("step images")
}

/// A job that does nothing: these tests are about the API around it.
async fn nothing(_: Job) -> Option<TextBlock> {
    None
}

async fn engine<F>(job: impl FnOnce(Job) -> F + Send + 'static) -> Engine
where
    F: Future<Output = Option<TextBlock>> + Send + 'static,
{
    let folder = Folder::new("server");
    for name in ["workspace", "state"] {
        std::fs::create_dir(folder.path().join(name)).expect("folder");
    }
    std::fs::write(folder.path().join("workspace/Cargo.toml"), "").expect("marker");
    engine_in(folder, job).await
}

async fn engine_in<F>(folder: Folder, job: impl FnOnce(Job) -> F + Send + 'static) -> Engine
where
    F: Future<Output = Option<TextBlock>> + Send + 'static,
{
    let listener = TcpListener::bind("127.0.0.1:0").await.expect("port");
    let address = listener.local_addr().expect("address");
    let config = ServeConfig {
        session_key: SessionKey::parse(KEY).expect("key"),
        workspace: folder.path().join("workspace"),
        state: folder.path().join("state"),
        step_images: step_images(),
    };
    let served = tokio::spawn(serve(listener, config, job));
    Engine {
        folder,
        address,
        served,
    }
}

impl Engine {
    /// Sends `request` as it is and reads the whole answer: status, head, body.
    async fn raw(&self, request: &[u8]) -> (u16, String, Vec<u8>) {
        let mut stream = TcpStream::connect(self.address).await.expect("connect");
        stream.write_all(request).await.expect("write");
        let mut answer = Vec::new();
        let read = stream.read_to_end(&mut answer);
        // An engine that closes with unread input resets the connection after its answer.
        let _ = timeout(SOON, read).await.expect("an answer in time");
        let end = answer
            .windows(4)
            .position(|w| w == b"\r\n\r\n")
            .expect("a head");
        let head = String::from_utf8(answer[..end].to_vec()).expect("ASCII");
        let status = head[9..12].parse().expect("status");
        (status, head, answer[end + 4..].to_vec())
    }

    async fn call(&self, method: &str, path: &str, body: &str) -> (u16, Vec<u8>) {
        let (status, _, body) = self
            .raw(format!("{}{body}", head(method, path, Some(KEY), body.len())).as_bytes())
            .await;
        (status, body)
    }

    async fn post(&self, path: &str, body: &Value) -> u16 {
        let (status, answer) = self.call("POST", path, &body.to_string()).await;
        assert!(answer.is_empty(), "{path} {status} has a body");
        status
    }

    async fn poll(&self, last_seq: u64) -> Value {
        let body = json!({"api_version": 1, "last_seq": last_seq}).to_string();
        let (status, answer) = self.call("POST", "/v1/poll", &body).await;
        assert_eq!(status, 200);
        parse_poll_response(&answer).expect("a poll response of the contract");
        serde_json::from_slice(&answer).expect("JSON")
    }

    /// Polls until `done` likes the answer.
    async fn poll_until(&self, done: impl Fn(&Value) -> bool) -> Value {
        let wait = async {
            loop {
                let polled = self.poll(0).await;
                if done(&polled) {
                    return polled;
                }
                sleep(Duration::from_millis(5)).await;
            }
        };
        timeout(SOON, wait).await.expect("in time")
    }

    async fn result(&self) -> Value {
        let (status, answer) = self.call("GET", "/v1/result", "").await;
        assert_eq!(status, 200);
        parse_run_result(&answer).expect("a run result of the contract");
        serde_json::from_slice(&answer).expect("JSON")
    }

    /// The types of the events, once the run is finished.
    async fn finished(&self) -> (Vec<String>, Value) {
        let polled = self.poll_until(|p| p["state"] == "finished").await;
        let events = polled["events"].as_array().expect("events").clone();
        let types = events.iter().map(|e| e["type"].as_str().expect("type"));
        let last = events.last().expect("an event")["payload"].clone();
        (types.map(str::to_owned).collect(), last)
    }

    async fn exit(self) -> Served {
        timeout(SOON, self.served)
            .await
            .expect("it exits")
            .expect("joined")
            .expect("no error")
    }
}

fn head(method: &str, path: &str, key: Option<&str>, length: usize) -> String {
    let key = key.map_or(String::new(), |k| format!("X-Session-API-Key: {k}\r\n"));
    format!(
        "{method} {path} HTTP/1.1\r\nHost: engine\r\nConnection: close\r\n{key}\
         Content-Length: {length}\r\n\r\n"
    )
}

/// A `start` with this contract, valid now.
fn start(mut contract: Value) -> Value {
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
        "model_gateway": "litellm:4000",
        "task": {
            "spec": {"text": "s", "truncated": false},
            "plan": {"text": "p", "truncated": false},
            "feedback": null
        },
    })
}

fn a_start() -> Value {
    start(an_enforceable_contract())
}

fn stop() -> Value {
    json!({"api_version": 1, "reason": "kill"})
}

fn step_result(id: u64, exit_code: u8) -> Value {
    json!({"api_version": 1, "step_id": id, "ended": "exited", "exit_code": exit_code,
           "output": "", "output_truncated": false})
}

/// The step of the fixture, under the ID the engine gives it.
fn a_step(step_id: StepId) -> StepRequest {
    let file = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../../contracts/fixtures/valid/poll_response.json");
    let polled = parse_poll_response(&std::fs::read(file).expect("fixture")).expect("valid");
    StepRequest {
        step_id,
        ..polled.step.expect("a step")
    }
}

#[test]
fn a_session_key_has_the_form_the_runner_makes() {
    for good in [KEY, &"a".repeat(32), &"Z".repeat(128)] {
        assert!(SessionKey::parse(good).is_some(), "{good}");
    }
    for bad in ["", &"a".repeat(31), &"a".repeat(129), &format!("{KEY} ")] {
        assert!(SessionKey::parse(bad).is_none(), "{bad}");
    }
    let shown = format!("{:?}", SessionKey::parse(KEY));
    assert!(!shown.contains(KEY));
}

#[tokio::test]
async fn the_health_check_needs_no_key_and_tells_nothing() {
    let engine = engine(nothing).await;
    for _ in 0..2 {
        let (status, _, body) = engine.raw(head("GET", "/health", None, 0).as_bytes()).await;
        assert_eq!((status, body.len()), (204, 0));
        engine.post("/v1/start", &a_start()).await;
    }
}

/// Whoever has no key learns nothing, not even which paths there are.
#[tokio::test]
async fn without_the_key_every_call_is_401_before_its_body_is_read() {
    let engine = engine(nothing).await;
    let short = &KEY[..KEY.len() - 1];
    for (method, path) in [
        ("POST", "/v1/start"),
        ("POST", "/v1/poll"),
        ("POST", "/v1/step-result"),
        ("POST", "/v1/stop"),
        ("GET", "/v1/result"),
        ("GET", "/v1/start"),
        ("POST", "/health"),
        ("GET", "/other"),
    ] {
        for key in [None, Some("x"), Some(short)] {
            // The body it announces never comes, and is over every limit.
            let request = head(method, path, key, 1 << 40);
            let (status, _, body) = engine.raw(request.as_bytes()).await;
            assert_eq!((status, body.len()), (401, 0), "{method} {path} {key:?}");
        }
    }
    for (method, path) in [("GET", "/v1/start"), ("POST", "/health"), ("GET", "/other")] {
        assert_eq!(
            engine.call(method, path, "").await.0,
            404,
            "{method} {path}"
        );
    }
}

#[tokio::test]
async fn a_body_is_read_up_to_its_limit_only() {
    let engine = engine(nothing).await;
    for (path, body) in [
        ("/v1/start", EngineApiBody::StartRequest),
        ("/v1/poll", EngineApiBody::PollRequest),
        ("/v1/step-result", EngineApiBody::StepResult),
        ("/v1/stop", EngineApiBody::StopRequest),
    ] {
        // Announced: refused without a byte of it.
        let request = head("POST", path, Some(KEY), body.max_bytes() + 1);
        let (status, _, answer) = engine.raw(request.as_bytes()).await;
        assert_eq!((status, answer.len()), (413, 0), "{path}");
    }
    // Not announced, and it never ends: refused once over the limit.
    let chunk = " ".repeat(5000);
    let request = format!(
        "POST /v1/poll HTTP/1.1\r\nHost: engine\r\nX-Session-API-Key: {KEY}\r\n\
         Transfer-Encoding: chunked\r\nConnection: close\r\n\r\n{:x}\r\n{chunk}\r\n",
        chunk.len()
    );
    assert_eq!(engine.raw(request.as_bytes()).await.0, 413);
    // A body of exactly the limit is read: it fails at the schema.
    let full = " ".repeat(EngineApiBody::PollRequest.max_bytes());
    assert_eq!(engine.call("POST", "/v1/poll", &full).await.0, 400);
}

#[tokio::test]
async fn size_then_schema_then_time_decide_the_error() {
    let engine = engine(nothing).await;
    let poll = json!({"api_version": 1, "last_seq": 0});
    let early = [
        ("/v1/poll", poll.clone()),
        ("/v1/stop", stop()),
        ("/v1/step-result", step_result(1, 0)),
    ];
    for (path, body) in &early {
        assert_eq!(engine.post(path, &json!({})).await, 400, "{path}");
        assert_eq!(engine.post(path, body).await, 409, "{path} before start");
    }
    assert_eq!(engine.call("GET", "/v1/result", "").await.0, 409);

    assert_eq!(
        engine.post("/v1/start", &json!({"api_version": 1})).await,
        400
    );
    assert_eq!(engine.post("/v1/start", &a_start()).await, 204);
    assert_eq!(engine.post("/v1/start", &a_start()).await, 409, "only once");
    assert_eq!(engine.post("/v1/start", &json!({})).await, 400);

    // No step was ever asked for, and no event has this seq.
    assert_eq!(
        engine.post("/v1/step-result", &step_result(1, 0)).await,
        409
    );
    let unknown = json!({"api_version": 1, "last_seq": 99});
    assert_eq!(engine.post("/v1/poll", &unknown).await, 409);
}

#[tokio::test]
async fn an_accepted_contract_ends_as_failed_until_there_is_a_job() {
    let engine = engine(nothing).await;
    assert_eq!(engine.post("/v1/start", &a_start()).await, 204);
    let (types, last) = engine.finished().await;
    assert_eq!(types, ["contract_accepted", "agent_failed"]);
    assert_eq!(last["reason"], "engine_error");
    let result = engine.result().await;
    assert_eq!(
        result,
        json!({"api_version": 1, "outcome": "failed", "reason": "engine_error", "report": null})
    );
    assert!(
        !engine.served.is_finished(),
        "the last event is not confirmed"
    );
    engine.poll(2).await;
    assert_eq!(engine.exit().await, Served::Done);
}

/// What a job will do from #119 on.
#[tokio::test]
async fn a_job_that_finished_gives_its_report() {
    let engine = engine(async |job: Job| {
        let totals = JobTotals::default();
        let end = JobEnd::Finished;
        for event in [JobEvent::Started, JobEvent::Ended { end, totals }] {
            job.control.observe(&event).expect("event");
        }
        serde_json::from_value(json!({"text": "the cause", "truncated": false})).ok()
    })
    .await;
    assert_eq!(engine.post("/v1/start", &a_start()).await, 204);
    let (types, _) = engine.finished().await;
    assert_eq!(
        types,
        ["contract_accepted", "engine_started", "agent_finished"]
    );
    assert_eq!(
        engine.result().await,
        json!({"api_version": 1, "outcome": "succeeded", "reason": null,
               "report": {"text": "the cause", "truncated": false}})
    );
}

/// The workspace is not there: the run is not refused, the engine is broken.
#[tokio::test]
async fn without_its_workspace_the_engine_takes_no_run() {
    let engine = engine(nothing).await;
    std::fs::remove_dir_all(engine.folder.path().join("workspace")).expect("removed");
    assert_eq!(engine.post("/v1/start", &a_start()).await, 500);
    let served = timeout(SOON, engine.served).await.expect("it exits");
    assert!(matches!(served, Ok(Err(ServeError::Workspace(_)))));
}

#[tokio::test]
async fn a_contract_the_engine_cannot_enforce_is_refused_before_the_job() {
    let change = |field: &str, value: Value| {
        let mut contract = an_enforceable_contract();
        contract[field] = value;
        start(contract)
    };
    let mut hooked = an_enforceable_contract();
    let chain = hooked["interceptors"].as_array_mut().expect("list");
    let mut last = chain.last().expect("one").clone();
    last["hook"] = json!("pre_tool");
    chain.push(last);
    let mut elsewhere = a_start();
    elsewhere["model_gateway"] = json!("other:4000");
    for (start, reason) in [
        (
            change("allowed_tools", json!(["bash"])),
            "tool_not_enforceable",
        ),
        (start(hooked), "interceptor_not_enforceable"),
        (change("repo_path", json!("none")), "folder_not_enforceable"),
        (elsewhere, "egress_not_enforceable"),
    ] {
        let engine = engine(|_| async { panic!("the job of a refused contract") }).await;
        assert_eq!(engine.post("/v1/start", &start).await, 204);
        let (types, last) = engine.finished().await;
        assert_eq!(types, ["contract_rejected"]);
        assert_eq!(last["reason"], reason);
        let result = engine.result().await;
        assert_eq!(result["outcome"], "refused");
        assert_eq!(result["reason"], reason);
        engine.poll(1).await;
        assert_eq!(engine.exit().await, Served::Done);
    }
}

/// The engine's image has no step image for Go here, so no step of the run could start.
#[tokio::test]
async fn a_language_without_a_step_image_is_refused_before_the_job() {
    let engine = engine(|_| async { panic!("the job of a refused contract") }).await;
    let workspace = engine.folder.path().join("workspace");
    std::fs::rename(workspace.join("Cargo.toml"), workspace.join("go.mod")).expect("marker");
    assert_eq!(engine.post("/v1/start", &a_start()).await, 204);
    let (types, last) = engine.finished().await;
    assert_eq!(types, ["contract_rejected"]);
    assert_eq!(last["reason"], "folder_not_enforceable");
}

#[tokio::test]
async fn the_job_gets_the_step_image_of_its_language() {
    let (tell, told) = tokio::sync::oneshot::channel();
    let engine = engine(async move |job: Job| {
        let _ = tell.send(job.image);
        None
    })
    .await;
    assert_eq!(engine.post("/v1/start", &a_start()).await, 204);
    let image = timeout(SOON, told).await.expect("in time").expect("image");
    assert_eq!(*image.digest, format!("sha256:{}", "a".repeat(64)));
    let caches: Vec<_> = image.caches.iter().map(|name| name.as_str()).collect();
    assert_eq!(caches, ["git", "registry"]);
}

#[tokio::test]
async fn a_step_stays_in_the_poll_until_its_result_comes() {
    let (tell, mut told) = tokio::sync::mpsc::unbounded_channel::<Option<StepResult>>();
    let engine = engine(async move |job: Job| {
        for _ in 0..2 {
            let _ = tell.send(job.steps.run(a_step).await);
        }
        None
    })
    .await;
    assert_eq!(engine.post("/v1/start", &a_start()).await, 204);
    engine.poll_until(|p| !p["step"].is_null()).await;
    for _ in 0..3 {
        let polled = engine.poll(1).await;
        assert_eq!(polled["step"]["step_id"], 1);
        assert_eq!(polled["state"], "running");
    }
    assert_eq!(
        engine.post("/v1/step-result", &step_result(2, 0)).await,
        409
    );
    assert_eq!(
        engine.post("/v1/step-result", &step_result(1, 7)).await,
        204
    );
    let first = told.recv().await.expect("told").expect("a result");
    assert_eq!(first.exit_code, Some(7));

    engine.poll_until(|p| p["step"]["step_id"] == 2).await;
    // Again, and with another content: nothing changes.
    assert_eq!(
        engine.post("/v1/step-result", &step_result(1, 9)).await,
        204
    );
    assert_eq!(engine.poll(1).await["step"]["step_id"], 2);
    assert!(told.try_recv().is_err());
    assert_eq!(
        engine.post("/v1/step-result", &step_result(2, 0)).await,
        204
    );
    let second = told.recv().await.expect("told").expect("a result");
    assert_eq!(second.exit_code, Some(0));
    engine.finished().await;
}

#[tokio::test]
async fn a_stop_takes_the_step_back_and_is_the_reason_of_the_run() {
    let engine = engine(async |job: Job| {
        tokio::select! {
            _ = job.steps.run(a_step) => {}
            () = job.control.token().cancelled() => sleep(Duration::from_millis(200)).await,
        }
        None
    })
    .await;
    assert_eq!(engine.post("/v1/start", &a_start()).await, 204);
    engine.poll_until(|p| !p["step"].is_null()).await;
    assert_eq!(engine.post("/v1/stop", &stop()).await, 204);
    let polled = engine.poll(0).await;
    assert_eq!(polled["state"], "stopping");
    assert_eq!(polled["step"], Value::Null);
    assert_eq!(
        engine.post("/v1/stop", &stop()).await,
        204,
        "also when it stops"
    );
    // The runner had started it already.
    assert_eq!(
        engine.post("/v1/step-result", &step_result(1, 0)).await,
        204
    );
    let (_, last) = engine.finished().await;
    assert_eq!(last["reason"], "kill");
    let result = engine.result().await;
    assert_eq!(
        (&result["outcome"], &result["reason"]),
        (&json!("stopped"), &json!("kill"))
    );
}

/// A step given up by the job is not offered any more.
#[tokio::test]
async fn a_step_nobody_waits_for_is_gone() {
    let steps = Steps::default();
    let given_up = timeout(Duration::from_millis(10), steps.run(a_step)).await;
    assert!(given_up.is_err());
    assert!(steps.pending().is_none());
    let next = tokio::join!(steps.run(a_step), async {
        tokio::task::yield_now().await;
        let id = steps.pending().expect("a step").step_id;
        assert_eq!(id, StepId(NonZeroU64::new(2).expect("2")));
        let result = serde_json::from_value(step_result(2, 0)).expect("result");
        steps.answer(result).expect("known");
    });
    assert!(next.0.is_some());
}

#[tokio::test(start_paused = true)]
async fn without_a_start_it_exits_after_a_minute() {
    let began = Instant::now();
    let engine = engine(nothing).await;
    let served = engine.served.await.expect("joined").expect("no error");
    assert_eq!(served, Served::NoStart);
    assert_eq!(began.elapsed().as_secs(), 60);
}

#[tokio::test]
async fn a_bad_start_does_not_give_it_more_time() {
    let began = Instant::now();
    let engine = engine(nothing).await;
    sleep(Duration::from_millis(1500)).await;
    assert_eq!(engine.post("/v1/start", &json!({})).await, 400);
    tokio::time::pause();
    let served = engine.served.await.expect("joined").expect("no error");
    assert_eq!(served, Served::NoStart);
    assert!(began.elapsed() < Duration::from_millis(61_200));
}

/// Also when the run is over and the runner never fetches the end.
#[tokio::test]
async fn without_a_poll_it_exits_after_two_minutes() {
    let engine = engine(nothing).await;
    assert_eq!(engine.post("/v1/start", &a_start()).await, 204);
    tokio::time::pause();
    let began = Instant::now();
    let served = engine.served.await.expect("joined").expect("no error");
    assert_eq!(served, Served::RunnerLost);
    let waited = began.elapsed().as_secs();
    assert!((118..=121).contains(&waited), "{waited}");
}

/// A `fetch` step is in the same network. A connection it leaves open must not hold the engine.
#[tokio::test]
async fn an_open_connection_does_not_keep_the_engine() {
    let engine = engine(nothing).await;
    let mut idle = TcpStream::connect(engine.address).await.expect("connect");
    idle.write_all(b"POST /v1/start HTTP/1.1\r\nHost:")
        .await
        .expect("half a head");
    let body = head("POST", "/v1/stop", Some(KEY), 100);
    let mut waiting = TcpStream::connect(engine.address).await.expect("connect");
    waiting.write_all(body.as_bytes()).await.expect("no body");
    assert_eq!(engine.post("/v1/start", &a_start()).await, 204);
    engine.finished().await;
    engine.result().await;
    engine.poll(2).await;
    assert_eq!(engine.exit().await, Served::Done);
}

/// After a crash the run that was over is not run again; its end can be fetched.
#[tokio::test]
async fn an_engine_that_comes_back_to_a_finished_run_only_hands_it_over() {
    let first = engine(nothing).await;
    let start = a_start();
    assert_eq!(first.post("/v1/start", &start).await, 204);
    first.finished().await;
    first.served.abort();
    let again = engine_in(first.folder, |_| async { panic!("a second job") }).await;
    assert_eq!(again.post("/v1/start", &start).await, 204);
    let (types, _) = again.finished().await;
    assert_eq!(types, ["contract_accepted", "agent_failed"]);
    assert_eq!(again.result().await["outcome"], "failed");
}

/// The engine cannot keep its events: the runner sees an error, and the engine is gone.
#[tokio::test]
async fn without_its_queue_the_engine_takes_no_run() {
    let engine = engine(nothing).await;
    std::fs::remove_dir(engine.folder.path().join("state")).expect("removed");
    assert_eq!(engine.post("/v1/start", &a_start()).await, 500);
    let served = timeout(SOON, engine.served).await.expect("it exits");
    assert!(matches!(served, Ok(Err(ServeError::Events(_)))));
}
