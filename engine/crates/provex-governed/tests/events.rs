//! ADR-C05 D4 and D6: the events the engine gives the runner, and the queue they wait in.

use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::Duration;

use aegis_ledger::{
    FailCause, GateStep, GateStepResult, JobEnd, JobEvent, JobObserver, JobTotals, StopCause,
};
use provex_contract::{
    RunEvent, StartRequest, parse_event, parse_poll_response, parse_start_request,
};
use provex_governed::{
    AcceptedContract, EventsError, RejectReason, RunEvents, RunIds, accept_start,
};
use serde_json::{Value, json};
use support::{Signer, a_contract};

mod support;

/// 2026-12-27T08:00:00.001Z, within the validity of every valid fixture.
const NOW_MS: i64 = 1_798_358_400_001;
const STEPS: [&str; 11] = [
    "scope",
    "secrets",
    "dependencies",
    "format",
    "lint",
    "typecheck",
    "repro_test",
    "test",
    "coverage",
    "sonar",
    "integrity",
];

/// A folder of its own, as the run's state volume.
struct State(PathBuf);

impl State {
    fn new() -> Self {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let n = NEXT.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("provex-events-{}-{n}", std::process::id()));
        fs::create_dir_all(&dir).expect("state folder");
        Self(dir)
    }

    fn file(&self) -> PathBuf {
        self.0.join("events.jsonl")
    }

    fn open(&self, ids: RunIds) -> RunEvents {
        RunEvents::open(&self.file(), ids).expect("queue")
    }
}

impl Drop for State {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

/// The start request of `contract`, as the runner sends it, after `change`.
fn start_with(contract: &Value, change: impl FnOnce(&mut Value)) -> StartRequest {
    let signer = Signer::new();
    let mut start = json!({
        "api_version": 1,
        "run_id": contract["run_id"],
        "tenant_id": contract["tenant_id"],
        "correlation_id": contract["correlation_id"],
        "envelope": String::from_utf8(signer.envelope(contract)).expect("UTF-8"),
        "public_keys": [{"version": 1, "key": signer.public_key()}],
        "virtual_key": "sk-fixture-not-a-key",
        "model_gateway": "litellm:4000",
        "task": {"spec": {"text": "s", "truncated": false}, "plan": {"text": "p", "truncated": false}, "feedback": null},
    });
    change(&mut start);
    parse_start_request(start.to_string().as_bytes()).expect("start request")
}

fn start() -> StartRequest {
    start_with(&a_contract(), |_| {})
}

fn accepted(start: &StartRequest) -> AcceptedContract {
    accept_start(start, NOW_MS).expect("accepted")
}

/// The queue of a run whose job has started, and its contract.
fn running(state: &State) -> (RunEvents, StartRequest) {
    let start = start();
    let events = state.open(RunIds::from(&start));
    events.accepted(&accepted(&start)).expect("accepted");
    events.observe(&JobEvent::Started).expect("started");
    (events, start)
}

fn gate(result: GateStepResult) -> JobEvent {
    JobEvent::GateRan(
        STEPS
            .iter()
            .map(|code| GateStep {
                code,
                result,
                duration: Duration::from_micros(1_234_567),
            })
            .collect(),
    )
}

fn ended(end: JobEnd) -> JobEvent {
    JobEvent::Ended {
        end,
        totals: JobTotals {
            iterations: 12,
            changed_files: 3,
            input_tokens: 9_000,
            output_tokens: 800,
            cost_usd: 0.1234561,
        },
    }
}

/// Every event in the queue, over as many polls as it takes.
fn all(events: &RunEvents) -> Vec<Value> {
    let mut out: Vec<Value> = vec![];
    loop {
        let page = events.after(out.len() as u64).expect("page");
        if page.is_empty() {
            return out;
        }
        out.extend(page.iter().map(|e| serde_json::to_value(e).expect("JSON")));
    }
}

fn types(events: &RunEvents) -> Vec<String> {
    let text = |e: &Value| e["type"].as_str().expect("type").to_owned();
    all(events).iter().map(text).collect()
}

#[test]
fn a_run_tells_its_story_in_order() {
    let state = State::new();
    let (events, start) = running(&state);
    events.observe(&gate(GateStepResult::Fail)).expect("gate");
    events.observe(&gate(GateStepResult::Pass)).expect("gate");
    assert!(!events.is_over().expect("queue"));
    events.observe(&ended(JobEnd::Finished)).expect("ended");
    assert!(events.is_over().expect("queue"));

    let got = all(&events);
    assert_eq!(got.len(), 2 + 2 * 11 + 1);
    assert_eq!(events.last_seq().expect("queue"), 25);
    for (at, event) in got.iter().enumerate() {
        parse_event(event.to_string().as_bytes()).expect("a valid event");
        assert_eq!(event["seq"], json!(at + 1));
        assert_eq!(event["source"], "engine");
        assert_eq!(event["run_id"], start.run_id.as_str());
        assert_eq!(event["tenant_id"], start.tenant_id.as_str());
        assert_eq!(event["correlation_id"], start.correlation_id.as_str());
    }
    let contract = a_contract();
    assert_eq!(got[0]["type"], "contract_accepted");
    assert_eq!(got[0]["payload"]["key_version"], 1);
    assert_eq!(
        got[0]["payload"]["contract_sha256"],
        support::sha256_hex(&support::canonical(&contract))
    );
    assert_eq!(got[1]["type"], "engine_started");
    assert_eq!(
        got[1]["payload"],
        json!({
            "engine_version": env!("CARGO_PKG_VERSION"),
            "agent_fingerprint": contract["agent"]["fingerprint"],
            "max_iterations": contract["max_iterations"],
            "max_duration_min": contract["max_duration_min"],
        })
    );
    for (attempt, result) in [(1, "fail"), (2, "pass")] {
        for (at, step) in STEPS.iter().enumerate() {
            let event = &got[2 + (attempt - 1) * 11 + at];
            assert_eq!(event["type"], "gate_step_finished");
            assert_eq!(
                event["payload"],
                json!({"step": step, "result": result, "attempt": attempt, "duration_ms": 1234})
            );
        }
    }
    assert_eq!(got[24]["type"], "agent_finished");
    assert_eq!(
        got[24]["payload"],
        json!({"iterations": 12, "changed_files": 3, "input_tokens": 9000, "output_tokens": 800, "cost_usd": "0.123457"})
    );
}

#[test]
fn every_event_has_an_id_of_its_own() {
    let state = State::new();
    let (events, _) = running(&state);
    events.observe(&gate(GateStepResult::NotRun)).expect("gate");
    let mut ids: Vec<_> = all(&events)
        .iter()
        .map(|e| e["event_id"].to_string())
        .collect();
    ids.sort();
    ids.dedup();
    assert_eq!(ids.len(), 13);
}

#[test]
fn how_the_job_ends_is_the_last_event() {
    let stopped = |reason: &str| {
        (
            "agent_stopped",
            json!({"reason": reason, "method": "graceful", "cost_usd": "0.123457"}),
        )
    };
    let failed = |reason: &str| {
        (
            "agent_failed",
            json!({"reason": reason, "cost_usd": "0.123457"}),
        )
    };
    for (end, (kind, payload)) in [
        (JobEnd::Stopped(StopCause::Cancelled), stopped("kill")),
        (JobEnd::Stopped(StopCause::Budget), stopped("budget")),
        (JobEnd::Stopped(StopCause::Duration), stopped("duration")),
        (
            JobEnd::Stopped(StopCause::Iterations),
            stopped("iterations"),
        ),
        (JobEnd::Failed(FailCause::GaveUp), failed("agent_gave_up")),
        (
            JobEnd::Failed(FailCause::NoUsableAnswer),
            failed("no_usable_answer"),
        ),
        (JobEnd::Failed(FailCause::GateFailed), failed("gate_failed")),
        (
            JobEnd::Failed(FailCause::ModelGateway),
            failed("model_gateway_failed"),
        ),
        (JobEnd::Failed(FailCause::Engine), failed("engine_error")),
    ] {
        let state = State::new();
        let (events, _) = running(&state);
        events.observe(&ended(end)).expect("ended");
        let got = all(&events);
        assert_eq!(got.len(), 3, "{end:?}");
        assert_eq!(got[2]["type"], kind, "{end:?}");
        assert_eq!(got[2]["payload"], payload, "{end:?}");
        for after in [JobEvent::Started, gate(GateStepResult::Pass), ended(end)] {
            assert!(events.observe(&after).is_err(), "{after:?} after {end:?}");
        }
        assert_eq!(all(&events).len(), 3);
    }
}

#[test]
fn a_loop_is_told_right_before_the_stop() {
    let state = State::new();
    let (events, _) = running(&state);
    let end = JobEnd::Stopped(StopCause::Loop { times: 6, limit: 5 });
    events.observe(&ended(end)).expect("ended");
    let got = all(&events);
    assert_eq!(got.len(), 4);
    assert_eq!(got[2]["type"], "loop_detected");
    assert_eq!(
        got[2]["payload"],
        json!({"identical_calls": 6, "threshold": 5, "idle_minutes": 0})
    );
    assert_eq!(
        got[3]["payload"],
        json!({"reason": "loop", "method": "graceful", "cost_usd": "0.123457"})
    );
}

#[test]
fn a_refused_contract_has_one_event_and_no_job() {
    let state = State::new();
    let start = start_with(&a_contract(), |s| s["envelope"] = json!("not an envelope"));
    let reason = accept_start(&start, NOW_MS).expect_err("refused");
    let events = state.open(RunIds::from(&start));
    events.rejected(reason).expect("rejected");
    let got = all(&events);
    assert_eq!(got.len(), 1);
    assert_eq!(got[0]["type"], "contract_rejected");
    assert_eq!(got[0]["payload"], json!({"reason": "malformed"}));
    assert_eq!(got[0]["run_id"], start.run_id.as_str());
    assert!(events.is_over().expect("queue"));
    assert!(events.observe(&JobEvent::Started).is_err());
    assert!(events.rejected(reason).is_err());
}

#[test]
fn nothing_comes_before_the_contract() {
    let state = State::new();
    let events = state.open(RunIds::from(&start()));
    for early in [
        JobEvent::Started,
        gate(GateStepResult::Pass),
        ended(JobEnd::Failed(FailCause::Engine)),
    ] {
        assert!(events.observe(&early).is_err(), "{early:?}");
    }
    assert_eq!(events.last_seq().expect("queue"), 0);
}

/// The engine can break between the contract and the job.
#[test]
fn a_run_can_fail_before_its_job_starts() {
    let state = State::new();
    let start = start();
    let events = state.open(RunIds::from(&start));
    events.accepted(&accepted(&start)).expect("accepted");
    assert!(events.observe(&gate(GateStepResult::Pass)).is_err());
    events
        .observe(&ended(JobEnd::Failed(FailCause::Engine)))
        .expect("ended");
    assert_eq!(types(&events), ["contract_accepted", "agent_failed"]);
}

#[test]
fn an_event_comes_again_the_same_until_it_is_confirmed() {
    let state = State::new();
    let (events, _) = running(&state);
    let first = events.after(0).expect("page");
    assert_eq!(first.len(), 2);
    assert_eq!(events.after(0).expect("page"), first);
    assert_eq!(events.after(1).expect("page"), first[1..]);
    assert!(events.after(2).expect("page").is_empty());
    assert!(matches!(events.after(3), Err(EventsError::UnknownSeq(3))));
}

#[test]
fn a_poll_takes_as_many_events_as_it_may_hold() {
    let state = State::new();
    let (events, _) = running(&state);
    for _ in 0..10 {
        events.observe(&gate(GateStepResult::Fail)).expect("gate");
    }
    let answer = |page: Vec<RunEvent>| {
        json!({
            "api_version": 1, "state": "running", "step": null, "events": page,
            "progress": {"model_calls": 1, "tool_calls": 0, "gate_steps": 110},
        })
    };
    let first = events.after(0).expect("page");
    assert_eq!(first.len(), 100);
    parse_poll_response(answer(first).to_string().as_bytes()).expect("a poll answer");
    let rest = events.after(100).expect("page");
    assert_eq!(rest.len(), 12);
    parse_poll_response(answer(rest).to_string().as_bytes()).expect("a poll answer");
}

#[test]
fn after_a_crash_the_events_go_on_without_a_gap() {
    let state = State::new();
    let (events, start) = running(&state);
    events.observe(&gate(GateStepResult::Fail)).expect("gate");
    let before = all(&events);
    drop(events);
    // The crash cut the last write in the middle of a line.
    let mut file = OpenOptions::new()
        .append(true)
        .open(state.file())
        .expect("file");
    file.write_all(br#"{"event_schema":1,"event_id":"8d9e"#)
        .expect("write");

    let events = state.open(RunIds::from(&start));
    assert_eq!(all(&events), before, "the same events with the same IDs");
    // The engine checks the contract and starts the job again: neither is new.
    events.accepted(&accepted(&start)).expect("accepted");
    events.observe(&JobEvent::Started).expect("started");
    assert_eq!(all(&events), before);

    events.observe(&gate(GateStepResult::Pass)).expect("gate");
    let got = all(&events);
    assert_eq!(got[..before.len()], before);
    assert_eq!(got.len(), before.len() + 11);
    assert_eq!(got[13]["seq"], 14);
    assert_eq!(got[13]["payload"]["attempt"], 2, "another attempt");
    let text = fs::read_to_string(state.file()).expect("file");
    assert_eq!(text.lines().count(), got.len());
    assert!(text.ends_with('\n'));
}

#[test]
fn a_run_that_ended_stays_ended_after_a_crash() {
    let state = State::new();
    let (events, start) = running(&state);
    events.observe(&ended(JobEnd::Finished)).expect("ended");
    drop(events);
    let events = state.open(RunIds::from(&start));
    assert!(events.is_over().expect("queue"));
    assert!(events.observe(&JobEvent::Started).is_err());
    assert_eq!(events.last_seq().expect("queue"), 3);
}

#[test]
fn another_contract_does_not_go_on_with_the_queue() {
    let state = State::new();
    let (events, start) = running(&state);
    drop(events);
    let mut other = a_contract();
    other["max_iterations"] = json!(7);
    let events = state.open(RunIds::from(&start));
    let refused = events.accepted(&accepted(&start_with(&other, |_| {})));
    assert!(
        matches!(refused, Err(EventsError::OtherContract)),
        "{refused:?}"
    );
}

fn refusal(path: &Path, ids: RunIds) -> String {
    RunEvents::open(path, ids).expect_err("refused").to_string()
}

#[test]
fn a_queue_that_is_not_this_runs_or_has_a_hole_is_refused() {
    let state = State::new();
    let (events, start) = running(&state);
    events.observe(&gate(GateStepResult::Pass)).expect("gate");
    drop(events);
    let good = fs::read_to_string(state.file()).expect("file");
    let lines: Vec<&str> = good.lines().collect();
    let ids = RunIds::from(&start);
    let without = |n: usize| {
        let kept = lines.iter().enumerate().filter(|(at, _)| *at != n);
        kept.map(|(_, l)| format!("{l}\n")).collect::<String>()
    };
    for (content, line) in [
        (without(1), 2),
        (format!("{good}{}\n", lines[12]), 14),
        (good.replacen("\"engine\"", "\"runner\"", 1), 1),
        (format!("{}\nSECRET\n", lines[0]), 2),
        (format!("{}\n\n{}\n", lines[0], lines[1]), 2),
    ] {
        fs::write(state.file(), content).expect("write");
        let error = refusal(&state.file(), ids.clone());
        assert!(error.starts_with(&format!("line {line} ")), "{error}");
        assert!(!error.contains("SECRET"));
    }
    fs::write(state.file(), &good).expect("write");
    let other: provex_contract::Uuid = "00000000-0000-4000-8000-000000000000"
        .parse()
        .expect("UUID");
    for change in [
        RunIds {
            run_id: other.clone(),
            ..ids.clone()
        },
        RunIds {
            tenant_id: other.clone(),
            ..ids.clone()
        },
        RunIds {
            correlation_id: other,
            ..ids.clone()
        },
    ] {
        assert!(refusal(&state.file(), change).starts_with("line 1 "));
    }
    assert_eq!(all(&state.open(ids)).len(), 13);
}

#[test]
fn a_queue_that_cannot_be_written_is_an_error() {
    let state = State::new();
    let ids = RunIds::from(&start());
    assert!(RunEvents::open(&state.0.join("missing/events.jsonl"), ids.clone()).is_err());
    assert!(RunEvents::open(&state.0, ids).is_err(), "a folder");
}

#[test]
fn a_contract_of_another_run_is_a_mismatch() {
    let contract = a_contract();
    accepted(&start());
    for field in ["run_id", "tenant_id", "correlation_id"] {
        let start = start_with(&contract, |s| {
            s[field] = json!("00000000-0000-4000-8000-000000000000");
        });
        assert_eq!(
            accept_start(&start, NOW_MS).err(),
            Some(RejectReason::Mismatch),
            "{field}"
        );
    }
}

#[test]
fn a_model_gateway_outside_the_egress_list_is_refused() {
    let start = start_with(&a_contract(), |s| {
        s["model_gateway"] = json!("elsewhere:4000")
    });
    assert_eq!(
        accept_start(&start, NOW_MS).err(),
        Some(RejectReason::EgressNotEnforceable)
    );
}

#[test]
fn a_start_request_is_held_to_its_keys() {
    let start = start_with(&a_contract(), |s| {
        s["public_keys"] = json!([{"version": 1, "key": Signer::new().public_key()}]);
    });
    assert_eq!(
        accept_start(&start, NOW_MS).err(),
        Some(RejectReason::BadSignature)
    );
}

#[test]
fn the_cost_is_never_rounded_down() {
    for (cost_usd, text) in [
        (0.0, "0"),
        (2.5, "2.5"),
        (0.07, "0.07"),
        (12.0, "12"),
        (0.000001, "0.000001"),
        (1e-9, "0.000001"),
        (0.9999999, "1"),
        (0.1234560000001, "0.123457"),
    ] {
        let state = State::new();
        let (events, _) = running(&state);
        let totals = JobTotals {
            cost_usd,
            ..JobTotals::default()
        };
        let end = JobEvent::Ended {
            end: JobEnd::Finished,
            totals,
        };
        events.observe(&end).expect("ended");
        assert_eq!(all(&events)[2]["payload"]["cost_usd"], text, "{cost_usd}");
    }
}
