//! ADR-C05 D6 (#117): the Run Events of a whole job, from the contract to the agent's end. The
//! job is the one of `lifecycle.rs`, the queue a file as on the run's state volume.

use std::path::PathBuf;
use std::sync::atomic::Ordering::SeqCst;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use aegis_gate::StepName;
use aegis_ledger::{
    JobEvent, JobObserver, LedgerError, LedgerStore, MemoryLedger, ObserverError, Outcome,
};
use aegis_lifecycle::{
    IssueInput, IssueReport, LifecycleError, Platform, RunConfig, run_issue_observed,
};
use aegis_provider::ContentBlock;
use aegis_router::{BudgetLimits, JobLimits};
use provex_contract::{StopRequestReason, parse_event};
use provex_governed::{RunControl, RunEvents, RunIds, accept};
use serde_json::{Value, json};
use tokio_util::sync::CancellationToken;

use crate::common::{Scratch, repo_with_bug, tools_ready};
use crate::lifecycle::{
    LightHangs, Scripted, WIDE, call, create_repro, fix, fixed_answer, governed, issue, platform,
    searches,
};
#[path = "../../provex-governed/tests/support/mod.rs"]
pub(crate) mod contracts;
use contracts::{Signer, a_contract};

/// Within the validity of every valid fixture.
const NOW_MS: i64 = 1_798_358_400_001;
/// Stands in every text a job handles.
const MARKER: &str = "ZQXMARK";

type Job = Arc<Platform<Scripted, MemoryLedger>>;

fn queue_file(scratch: &Scratch) -> PathBuf {
    scratch.0.join("events.jsonl")
}

/// The queue of the run, its contract accepted: what the engine does first, also after a crash.
fn events(scratch: &Scratch) -> Arc<RunEvents> {
    let contract = a_contract();
    let signer = Signer::new();
    let accepted = accept(&signer.envelope(&contract), &signer.keys(1), NOW_MS).expect("accepted");
    let ids = RunIds {
        run_id: accepted.contract().run_id.clone(),
        tenant_id: accepted.contract().tenant_id.clone(),
        correlation_id: accepted.contract().correlation_id.clone(),
    };
    let events = RunEvents::open(&queue_file(scratch), ids).expect("queue");
    events.accepted(&accepted).expect("accepted");
    Arc::new(events)
}

/// Every event `poll` gives, each checked with the parser of the contract.
fn told(events: &RunEvents) -> Vec<Value> {
    let mut out: Vec<Value> = vec![];
    loop {
        let page = events.after(out.len() as u64).expect("page");
        if page.is_empty() {
            break;
        }
        out.extend(page.iter().map(|e| serde_json::to_value(e).expect("JSON")));
    }
    for (at, event) in out.iter().enumerate() {
        parse_event(event.to_string().as_bytes()).expect("a valid event");
        assert_eq!(event["seq"], json!(at + 1), "no gap");
        assert_eq!(event["source"], "engine");
    }
    out
}

fn kinds(told: &[Value]) -> Vec<&str> {
    told.iter().map(|e| e["type"].as_str().unwrap()).collect()
}

/// As a governed run: no PR of the engine's own.
fn config(scratch: &Scratch, limits: JobLimits) -> RunConfig {
    let mut config = governed(scratch, limits);
    config.run.open_prs = false;
    config
}

async fn observed(
    p: &Job,
    issue: IssueInput,
    observer: Arc<dyn JobObserver>,
    cancel: CancellationToken,
) -> Result<IssueReport, LifecycleError> {
    run_issue_observed(Arc::clone(p), issue, Some(observer), cancel).await
}

fn answer(change: impl FnOnce(&mut Value)) -> Vec<ContentBlock> {
    let [ContentBlock::Text { text, .. }] = &fixed_answer()[..] else {
        panic!("one text")
    };
    let mut answer: Value = serde_json::from_str(text).unwrap();
    change(&mut answer);
    vec![ContentBlock::text(answer.to_string())]
}

/// `steps` are the events of one gate run: every step, in the gate's order.
fn assert_gate_run(steps: &[Value], attempt: u64) {
    assert_eq!(steps.len(), StepName::ALL.len());
    for (event, step) in steps.iter().zip(StepName::ALL) {
        assert_eq!(event["type"], "gate_step_finished");
        assert_eq!(event["payload"]["step"], step.id());
        assert_eq!(event["payload"]["attempt"], attempt);
    }
}

fn result<'a>(steps: &'a [Value], step: &str) -> &'a str {
    let event = steps.iter().find(|e| e["payload"]["step"] == step).unwrap();
    event["payload"]["result"].as_str().unwrap()
}

/// A first answer fails the gate, the second passes it; the issue, the code, its path, the answers
/// and the log of a gate step hold a marker.
#[tokio::test(flavor = "multi_thread")]
async fn a_job_tells_what_it_did_and_nothing_it_read_or_wrote() {
    if !tools_ready() {
        return;
    }
    let scratch = repo_with_bug();
    let path = format!("tests/{MARKER}.rs").to_lowercase();
    let test = format!(
        "//! {MARKER}\n#[test]\nfn fourth_item_is_refused() {{\n    let mut cart = fixture_rust::cart![1, 2, 3];\n    assert!(cart.add(4).is_err(), \"{MARKER}\");\n}}\n"
    );
    let marked = || {
        answer(|a| {
            a["cause"] = json!(format!("{MARKER} compared with `>`"));
            a["repro_test"]["files"] = json!([path]);
        })
    };
    let model = Scripted::new(
        vec![
            call("t1", "create_file", json!({"file": path, "content": test})),
            marked(),
            fix("t2"),
            marked(),
        ],
        vec![],
    );
    let p = platform(config(&scratch, WIDE), model);
    let issue = IssueInput {
        title: format!("{MARKER} cart accepts a fourth item"),
        body: format!("{MARKER}: `cart![1, 2, 3].add(4)` returns Ok(())."),
        url: format!("https://github.com/me/{MARKER}/issues/7"),
        ..issue()
    };
    let id = aegis_ledger::IssueId::parse(issue.id.clone()).unwrap();
    let events = events(&scratch);
    let report = observed(&p, issue, events.clone(), CancellationToken::new())
        .await
        .unwrap();
    assert_eq!(report.outcome, Outcome::PrOpened, "{report:?}");

    let told = told(&events);
    assert_eq!(told.len(), 2 + 11 + 11 + 1, "{:?}", kinds(&told));
    assert_eq!(kinds(&told[..2]), ["contract_accepted", "engine_started"]);
    let (failed, passed) = (&told[2..13], &told[13..24]);
    assert_gate_run(failed, 1);
    assert_gate_run(passed, 2);
    assert_eq!(result(failed, "scope"), "pass");
    assert_eq!(result(failed, "repro_test"), "fail");
    assert_eq!(result(failed, "test"), "not_run", "after a failure");
    assert_eq!(result(passed, "repro_test"), "pass");
    assert_eq!(result(passed, "sonar"), "not_run", "not set up");

    let record = p.store.record(&id).unwrap();
    let tokens = record.tokens.values();
    let input: u64 = tokens
        .clone()
        .map(|t| t.input + t.cache_write_5m + t.cache_write_1h + t.cache_read)
        .sum();
    let end = &told[24];
    assert_eq!(end["type"], "agent_finished");
    assert_eq!(end["payload"]["iterations"], 4);
    assert_eq!(end["payload"]["changed_files"], 2);
    assert_eq!(end["payload"]["input_tokens"], input);
    assert_eq!(
        end["payload"]["output_tokens"],
        tokens.map(|t| t.output).sum::<u64>()
    );
    let cost: f64 = end["payload"]["cost_usd"]
        .as_str()
        .unwrap()
        .parse()
        .unwrap();
    assert!((cost - record.cost_usd).abs() < 2e-6, "{cost}");

    // The marker did pass through the job, and reached no event.
    let asked = format!("{:?}", p.provider.requests.lock().unwrap());
    assert!(asked.contains(MARKER) && asked.contains(&path));
    let queue = std::fs::read_to_string(queue_file(&scratch)).unwrap();
    assert!(!queue.to_lowercase().contains(&MARKER.to_lowercase()));
    for text in ["cart", "fourth_item", ".rs", "github", "msg"] {
        assert!(!queue.contains(text), "{text}");
    }
}

/// The engine dies after a failed gate; the next process goes on from the checkpoint and the queue.
#[tokio::test(flavor = "multi_thread")]
async fn a_job_cut_short_goes_on_with_its_events() {
    if !tools_ready() {
        return;
    }
    let scratch = repo_with_bug();
    let model = Scripted::new(vec![create_repro("t1"), fixed_answer()], vec![]);
    model.hang_when_done.store(true, SeqCst);
    let p = platform(config(&scratch, WIDE), model);
    let first = tokio::spawn({
        let (p, events) = (Arc::clone(&p), events(&scratch));
        async move { observed(&p, issue(), events, CancellationToken::new()).await }
    });
    // The third call is in flight: the gate failed and its events are written.
    for _ in 0..1200 {
        if p.provider.requests_for("core").len() == 3 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    first.abort();
    let _ = first.await;

    let events = events(&scratch);
    let before = told(&events);
    assert_eq!(before.len(), 2 + 11, "{:?}", kinds(&before));
    p.provider
        .core
        .lock()
        .unwrap()
        .extend([fix("t2"), fixed_answer()]);
    p.provider.hang_when_done.store(false, SeqCst);
    let report = observed(&p, issue(), events.clone(), CancellationToken::new())
        .await
        .unwrap();
    assert_eq!(report.outcome, Outcome::PrOpened, "{report:?}");

    let told = told(&events);
    assert_eq!(told[..13], before, "sent again with the same IDs");
    assert_eq!(
        told.len(),
        13 + 11 + 1,
        "no second start: {:?}",
        kinds(&told)
    );
    assert_gate_run(&told[13..24], 2);
    assert_eq!(told[24]["type"], "agent_finished");
    assert_eq!(told[24]["payload"]["iterations"], 4, "the whole job's");
}

/// The events after `contract_accepted` of a job that ends before its gate.
async fn ends(limits: JobLimits, model: Scripted, cancel: CancellationToken) -> Vec<Value> {
    let scratch = repo_with_bug();
    let p = platform(config(&scratch, limits), model);
    let events = events(&scratch);
    observed(&p, issue(), events.clone(), cancel).await.unwrap();
    assert!(events.is_over().unwrap());
    let mut told = told(&events);
    assert_eq!(kinds(&told[..2]), ["contract_accepted", "engine_started"]);
    told.split_off(2)
}

/// The one event left, as its type and reason.
fn reason(told: &[Value]) -> (&str, &str) {
    let [event] = told else { panic!("{told:?}") };
    (
        event["type"].as_str().unwrap(),
        event["payload"]["reason"].as_str().unwrap(),
    )
}

fn scripted(core: Vec<Vec<ContentBlock>>) -> Scripted {
    Scripted::new(core, vec![])
}

#[tokio::test(flavor = "multi_thread")]
async fn a_limit_of_the_contract_stops_the_agent() {
    let calls = JobLimits {
        budget: BudgetLimits {
            max_model_calls: 2,
            ..WIDE.budget
        },
        ..WIDE
    };
    let cost = JobLimits {
        budget: BudgetLimits {
            max_cost_usd: 1e-9,
            ..WIDE.budget
        },
        ..WIDE
    };
    let time = JobLimits {
        max_duration: Duration::ZERO,
        ..WIDE
    };
    let go = CancellationToken::new;
    let told = ends(calls, scripted(searches(&["Cart", "Priced"])), go()).await;
    assert_eq!(reason(&told), ("agent_stopped", "iterations"));
    let told = ends(cost, scripted(vec![]), go()).await;
    assert_eq!(reason(&told), ("agent_stopped", "budget"));
    let blocked = scripted(vec![]);
    blocked.budget_used_up.store(true, SeqCst);
    let told = ends(WIDE, blocked, go()).await;
    assert_eq!(reason(&told), ("agent_stopped", "budget"));
    // Enough calls for the time to be up before the script is spent.
    let names: Vec<String> = (0..50).map(|n| format!("Cart{n}")).collect();
    let names: Vec<&str> = names.iter().map(String::as_str).collect();
    let told = ends(time, scripted(searches(&names)), go()).await;
    assert_eq!(reason(&told), ("agent_stopped", "duration"));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_cancel_is_a_kill() {
    let cancel = CancellationToken::new();
    cancel.cancel();
    let told = ends(WIDE, scripted(vec![]), cancel).await;
    assert_eq!(reason(&told), ("agent_stopped", "kill"));
}

/// Longer than a stop may take, shorter than any wait it must cut off.
const SOON: Duration = Duration::from_secs(60);

/// What a job with `model` ends as when its time is up after `seconds`. `change` sets up its tree.
async fn out_of_time(
    seconds: u64,
    model: Scripted,
    change: impl FnOnce(&Scratch, &mut RunConfig),
) -> (Scratch, Vec<Value>, IssueReport) {
    let scratch = repo_with_bug();
    let limits = JobLimits {
        max_duration: Duration::from_secs(seconds),
        ..WIDE
    };
    let mut config = config(&scratch, limits);
    change(&scratch, &mut config);
    let p = platform(config, model);
    let events = events(&scratch);
    let job = observed(&p, issue(), events.clone(), CancellationToken::new());
    let report = tokio::time::timeout(SOON, job).await.expect("stopped");
    let told = told(&events).split_off(2);
    (scratch, told, report.unwrap())
}

/// #115: the time limit ends a model call that never returns.
#[tokio::test(flavor = "multi_thread")]
async fn the_time_limit_cuts_off_a_model_call() {
    let model = scripted(vec![]);
    model.hang_when_done.store(true, SeqCst);
    let (_scratch, told, report) = out_of_time(3, model, |_, _| {}).await;
    assert_eq!(reason(&told), ("agent_stopped", "duration"));
    assert_eq!(
        report.reason.as_deref(),
        Some("reached the time limit of 3 s")
    );
}

/// #115: and a tool call, with every process it started.
#[cfg(unix)]
#[tokio::test(flavor = "multi_thread")]
async fn the_time_limit_cuts_off_a_tool_call_and_leaves_no_process() {
    let model = scripted(vec![call("t1", "run_tests", json!({"test": "slow"}))]);
    let (scratch, told, _) = out_of_time(10, model, |scratch, config| {
        let pid = scratch.0.join("pid");
        let step = format!("echo $$ > '{}'; sleep 600; true", pid.display());
        let gate = config.repo.overrides["gate"].as_table_mut().unwrap();
        gate.insert(
            "repro_test".into(),
            vec!["sh", "-c", &step, "{test}"].into(),
        );
    })
    .await;
    assert_eq!(reason(&told), ("agent_stopped", "duration"));
    let pid = std::fs::read_to_string(scratch.0.join("pid")).expect("the test ran");
    let group = format!("-{}", pid.trim());
    let alive = std::process::Command::new("kill")
        .args(["-0", "--", &group])
        .output()
        .unwrap();
    assert!(!alive.status.success(), "process group {group} is left");
}

/// #115: a stop from outside takes the same path.
#[tokio::test(flavor = "multi_thread")]
async fn a_cancel_cuts_off_a_model_call() {
    let model = scripted(vec![]);
    model.hang_when_done.store(true, SeqCst);
    let cancel = CancellationToken::new();
    let kill = cancel.clone();
    *model.on_last.lock().unwrap() = Some(Box::new(move || kill.cancel()));
    let told = tokio::time::timeout(SOON, ends(WIDE, model, cancel))
        .await
        .expect("stopped");
    assert_eq!(reason(&told), ("agent_stopped", "kill"));
}

/// #115: as the Engine API stops a run: whatever Light is asked for, its call is cut off, and the
/// run ends with the reason of the stop.
#[tokio::test(flavor = "multi_thread")]
async fn a_stop_of_the_runner_cuts_off_lights_calls() {
    for hangs in [LightHangs::Always, LightHangs::OnGate] {
        if hangs == LightHangs::OnGate && !tools_ready() {
            return;
        }
        let scratch = repo_with_bug();
        let model = scripted(vec![create_repro("t1"), fixed_answer()]);
        *model.light_hangs.lock().unwrap() = Some(hangs);
        let p = platform(config(&scratch, WIDE), model);
        let control = Arc::new(RunControl::new(events(&scratch)));
        let asked = match hangs {
            LightHangs::Always => 1,
            LightHangs::OnGate => 2,
        };
        let job = observed(&p, issue(), control.clone(), control.token().clone());
        let stop = async {
            while p.provider.requests_for("light").len() < asked {
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
            control.stop(StopRequestReason::Budget);
        };
        let (report, ()) = tokio::join!(control.run(job), stop);
        report.unwrap().expect("it ended by itself").unwrap();
        let told = told(control.events());
        assert_eq!(reason(&told[told.len() - 1..]), ("agent_stopped", "budget"));
        assert_eq!(p.provider.requests_for("light").len(), asked);
    }
}

/// Runs a job until Core's second call, which hangs, and lets it die there. Its checkpoint says
/// that it first started `ago`, when given.
async fn cut_short(scratch: &Scratch, limits: JobLimits, ago: Option<Duration>) -> (Job, u64) {
    let model = scripted(searches(&["Cart"]));
    model.hang_when_done.store(true, SeqCst);
    let p = platform(config(scratch, limits), model);
    let first = tokio::spawn({
        let (p, events) = (Arc::clone(&p), events(scratch));
        async move { observed(&p, issue(), events, CancellationToken::new()).await }
    });
    for _ in 0..600 {
        if p.provider.requests_for("core").len() == 2 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    first.abort();
    let _ = first.await;
    let id = aegis_ledger::IssueId::parse("fixture-7").unwrap();
    let mut kept = p.store.checkpoint(&id).await.unwrap().expect("checkpoint");
    let started = kept.state["started_at_ms"].as_u64().expect("a start");
    let started = started - ago.map_or(0, |ago| u64::try_from(ago.as_millis()).unwrap());
    kept.state["started_at_ms"] = json!(started);
    p.store.save_checkpoint(&id, &kept).await.unwrap();
    (p, started)
}

/// #115: also one that died before its first model call ended, which has no work to go on from.
#[tokio::test(flavor = "multi_thread")]
async fn a_job_that_died_early_has_the_time_it_has_left() {
    let scratch = repo_with_bug();
    let model = scripted(vec![]);
    *model.light_hangs.lock().unwrap() = Some(LightHangs::Always);
    let p = platform(config(&scratch, WIDE), model);
    let first = tokio::spawn({
        let (p, events) = (Arc::clone(&p), events(&scratch));
        async move { observed(&p, issue(), events, CancellationToken::new()).await }
    });
    while p.provider.requests_for("light").is_empty() {
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    first.abort();
    let _ = first.await;
    let id = aegis_ledger::IssueId::parse("fixture-7").unwrap();
    let mut kept = p.store.checkpoint(&id).await.unwrap().expect("its start");
    let started = kept.state["started_at_ms"].as_u64().expect("a start");
    kept.state["started_at_ms"] = json!(started - 3_600_000);
    p.store.save_checkpoint(&id, &kept).await.unwrap();

    let events = events(&scratch);
    observed(&p, issue(), events.clone(), CancellationToken::new())
        .await
        .unwrap();
    assert_eq!(reason(&told(&events)[2..]), ("agent_stopped", "duration"));
    assert_eq!(p.provider.requests_for("light").len(), 1, "asked no more");
}

/// #115: a call that nothing cuts off, here of a lane a governed run does not use, is given up with
/// the job.
#[tokio::test(flavor = "multi_thread")]
async fn a_stopped_job_that_does_not_end_is_given_up() {
    let scratch = repo_with_bug();
    let model = scripted(vec![]);
    *model.light_hangs.lock().unwrap() = Some(LightHangs::Always);
    let p = platform(config(&scratch, WIDE), model);
    let spike = IssueInput {
        kind: Some(aegis_ledger::IssueKind::Anomaly),
        ..issue()
    };
    let events = events(&scratch);
    let cancel = CancellationToken::new();
    let job = observed(&p, spike, events.clone(), cancel.clone());
    let stop = async {
        while p.provider.requests_for("light").is_empty() {
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        cancel.cancel();
    };
    let both = async { tokio::join!(job, stop) };
    let (report, ()) = tokio::time::timeout(SOON, both).await.expect("given up");
    assert_eq!(report.unwrap().reason.as_deref(), Some("cancelled"));
    assert_eq!(reason(&told(&events)[2..]), ("agent_stopped", "kill"));
}

/// #115: a resumed job has only the time it has left, here 5 s of an hour.
#[tokio::test(flavor = "multi_thread")]
async fn a_resumed_job_has_the_time_it_has_left() {
    let scratch = repo_with_bug();
    let almost = WIDE.max_duration - Duration::from_secs(5);
    let (p, _) = cut_short(&scratch, WIDE, Some(almost)).await;
    let events = events(&scratch);
    let job = observed(&p, issue(), events.clone(), CancellationToken::new());
    let report = tokio::time::timeout(SOON, job).await.expect("stopped");
    assert_eq!(
        report.unwrap().reason.as_deref(),
        Some("reached the time limit of 3600 s")
    );
    assert_eq!(reason(&told(&events)[2..]), ("agent_stopped", "duration"));
}

/// #115: the time the engine was down counts too, and nothing more is paid for.
#[tokio::test(flavor = "multi_thread")]
async fn a_job_resumed_after_its_time_asks_no_model() {
    let scratch = repo_with_bug();
    let (p, _) = cut_short(&scratch, WIDE, Some(WIDE.max_duration)).await;
    let asked = p.provider.requests.lock().unwrap().len();
    let events = events(&scratch);
    observed(&p, issue(), events.clone(), CancellationToken::new())
        .await
        .unwrap();
    let told = told(&events);
    assert_eq!(reason(&told[2..]), ("agent_stopped", "duration"));
    assert_eq!(p.provider.requests.lock().unwrap().len(), asked);
    // What it spent before the crash, once (ADR-C09 D2, D5).
    let id = aegis_ledger::IssueId::parse("fixture-7").unwrap();
    let spent = p.store.events(&id).await.unwrap();
    let spent = aegis_ledger::IssueRecord::from_events(id, &spent).cost_usd;
    assert!(spent > 0.0);
    let cost: f64 = told[2]["payload"]["cost_usd"]
        .as_str()
        .expect("a total")
        .parse()
        .unwrap();
    assert!((cost - spent).abs() < 2e-6, "{cost} of {spent}");
}

/// #115: a job resumed twice still counts from its first start.
#[tokio::test(flavor = "multi_thread")]
async fn a_checkpoint_of_a_resumed_job_keeps_the_first_start() {
    let scratch = repo_with_bug();
    let (p, started) = cut_short(&scratch, WIDE, Some(Duration::from_secs(600))).await;
    p.provider
        .core
        .lock()
        .unwrap()
        .extend(searches(&["Priced"]));
    let second = tokio::spawn({
        let (p, events) = (Arc::clone(&p), events(&scratch));
        async move { observed(&p, issue(), events, CancellationToken::new()).await }
    });
    for _ in 0..600 {
        if p.provider.requests_for("core").len() == 4 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    second.abort();
    let _ = second.await;
    let id = aegis_ledger::IssueId::parse("fixture-7").unwrap();
    let kept = p.store.checkpoint(&id).await.unwrap().expect("checkpoint");
    assert_eq!(kept.turn, 2, "a checkpoint of the second process");
    assert_eq!(kept.state["started_at_ms"], json!(started));
}

/// The platform takes back the key of a killed run, so the call in flight fails (ADR-C05 D8).
#[tokio::test(flavor = "multi_thread")]
async fn a_call_that_fails_after_a_cancel_is_a_kill() {
    let cancel = CancellationToken::new();
    let model = scripted(vec![]);
    model.down.store(true, SeqCst);
    let kill = cancel.clone();
    *model.on_last.lock().unwrap() = Some(Box::new(move || kill.cancel()));
    let told = ends(WIDE, model, cancel).await;
    assert_eq!(reason(&told), ("agent_stopped", "kill"));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_patch_the_gate_never_passes_fails() {
    if !tools_ready() {
        return;
    }
    let model = Scripted::new(
        vec![create_repro("t1"), fixed_answer(), fixed_answer()],
        vec![fixed_answer(), fixed_answer()],
    );
    let told = ends(WIDE, model, CancellationToken::new()).await;
    let (end, gates) = told.split_last().unwrap();
    for (steps, attempt) in gates.chunks(11).zip(1..) {
        assert_gate_run(steps, attempt);
        assert_eq!(result(steps, "repro_test"), "fail");
    }
    assert_eq!(gates.len(), 4 * 11);
    assert_eq!(
        reason(std::slice::from_ref(end)),
        ("agent_failed", "gate_failed")
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn a_loop_is_detected_then_stopped() {
    let limits = JobLimits {
        loop_threshold: 3,
        ..WIDE
    };
    let model = scripted(searches(&["Cart"; 4]));
    let told = ends(limits, model, CancellationToken::new()).await;
    assert_eq!(kinds(&told), ["loop_detected", "agent_stopped"]);
    assert_eq!(
        told[0]["payload"],
        json!({"identical_calls": 4, "threshold": 3, "idle_minutes": 0})
    );
    assert_eq!(told[1]["payload"]["reason"], "loop");
}

#[tokio::test(flavor = "multi_thread")]
async fn an_agent_without_a_patch_fails() {
    let go = CancellationToken::new;
    let gave_up = answer(|a| {
        *a = json!({"status": "stopped", "stop_reason": MARKER});
    });
    let told = ends(WIDE, scripted(vec![gave_up]), go()).await;
    assert_eq!(reason(&told), ("agent_failed", "agent_gave_up"));

    let unread = vec![ContentBlock::text(MARKER)];
    let told = ends(WIDE, scripted(vec![unread; 3]), go()).await;
    assert_eq!(reason(&told), ("agent_failed", "no_usable_answer"));

    let unsourced = answer(|a| a["changes"][0]["location"] = json!("src/none.rs:1"));
    let told = ends(WIDE, scripted(vec![unsourced; 3]), go()).await;
    assert_eq!(reason(&told), ("agent_failed", "no_usable_answer"));

    let down = scripted(vec![]);
    down.down.store(true, SeqCst);
    let told = ends(WIDE, down, go()).await;
    assert_eq!(reason(&told), ("agent_failed", "model_gateway_failed"));
}

/// The base does not resolve, so the job breaks before any model call of Core.
#[tokio::test(flavor = "multi_thread")]
async fn an_error_of_the_engine_is_told_without_its_text() {
    let scratch = repo_with_bug();
    let p = platform(config(&scratch, WIDE), scripted(vec![]));
    let events = events(&scratch);
    let issue = IssueInput {
        base: Some(format!("no-such-{MARKER}")),
        ..issue()
    };
    let report = observed(&p, issue, events.clone(), CancellationToken::new())
        .await
        .unwrap();
    assert!(report.reason.unwrap().contains(MARKER));
    assert_eq!(
        reason(&told(&events)[2..]),
        ("agent_failed", "engine_error")
    );
    let queue = std::fs::read_to_string(queue_file(&scratch)).unwrap();
    assert!(!queue.contains(MARKER));
}

/// Refuses the events from the `from`-th on.
#[derive(Debug)]
struct Full {
    from: usize,
    seen: Mutex<usize>,
}

impl JobObserver for Full {
    fn observe(&self, _: &JobEvent) -> Result<(), ObserverError> {
        let mut seen = self.seen.lock().unwrap();
        *seen += 1;
        if *seen > self.from {
            return Err(ObserverError("disk full".into()));
        }
        Ok(())
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn a_job_whose_events_cannot_be_written_stops() {
    for from in [0, 1] {
        let scratch = repo_with_bug();
        let gave_up = answer(|a| *a = json!({"status": "stopped", "stop_reason": "x"}));
        let p = platform(config(&scratch, WIDE), scripted(vec![gave_up]));
        let full = Arc::new(Full {
            from,
            seen: Mutex::new(0),
        });
        let error = observed(&p, issue(), full, CancellationToken::new())
            .await
            .expect_err("no report");
        assert!(
            matches!(&error, LifecycleError::Ledger(LedgerError::Observer(why)) if why == "disk full"),
            "{error:?}"
        );
        // Without the start no model is asked; without the end the ledger still closes the job.
        assert_eq!(p.provider.requests.lock().unwrap().is_empty(), from == 0);
        let id = aegis_ledger::IssueId::parse("fixture-7").unwrap();
        let record = p.store.events(&id).await.unwrap();
        assert_eq!(record.is_empty(), from == 0);
        if from == 1 {
            let record = p.store.record(&id).unwrap();
            assert_eq!(record.outcome, Some(Outcome::StoppedSteps));
        }
    }
}
