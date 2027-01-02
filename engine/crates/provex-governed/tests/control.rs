//! ADR-C05 D7 and D8: how the engine stops, and how long it waits for the runner.

use std::future::pending;
use std::sync::Arc;
use std::time::Duration;

use aegis_ledger::{JobCounts, JobEnd, JobEvent, JobObserver, JobTotals, StopCause};
use provex_contract::{
    PollResponseState as State, StopRequestReason as Reason, parse_start_request,
};
use provex_governed::{EventsError, Release, RunControl, RunEvents, RunIds, accept_start};
use serde_json::{Value, json};
use support::{Folder, Signer, a_contract};
use tokio::time::{Instant, sleep, timeout};

mod support;

const NOW_MS: i64 = 1_798_358_400_001;
const SECOND: Duration = Duration::from_secs(1);
const HOUR: Duration = Duration::from_secs(3600);

/// A run whose contract is accepted, as at the receipt of `start`.
fn a_run() -> (Folder, Arc<RunControl>) {
    let folder = Folder::new("control");
    let (contract, signer) = (a_contract(), Signer::new());
    let start = json!({
        "api_version": 1,
        "run_id": contract["run_id"],
        "tenant_id": contract["tenant_id"],
        "correlation_id": contract["correlation_id"],
        "envelope": String::from_utf8(signer.envelope(&contract)).expect("UTF-8"),
        "public_keys": [{"version": 1, "key": signer.public_key()}],
        "virtual_key": "sk-fixture-not-a-key",
        "model_gateway": "litellm:4000",
        "task": {"spec": {"text": "s", "truncated": false}, "plan": {"text": "p", "truncated": false}, "feedback": null},
    });
    let start = parse_start_request(start.to_string().as_bytes()).expect("start");
    let events =
        RunEvents::open(&folder.path().join("events.jsonl"), RunIds::from(&start)).expect("queue");
    let accepted = accept_start(&start, NOW_MS).expect("accepted");
    events.accepted(&accepted).expect("event");
    (folder, Arc::new(RunControl::new(Arc::new(events))))
}

fn ended(control: &RunControl, end: JobEnd) {
    let totals = JobTotals::default();
    let event = JobEvent::Ended { end, totals };
    control.observe(&event).expect("ended");
}

/// A job that works until it is cancelled, takes 3 s to clean up, and tells its end.
async fn job(control: Arc<RunControl>) -> &'static str {
    control.observe(&JobEvent::Started).expect("started");
    control.token().cancelled().await;
    sleep(3 * SECOND).await;
    ended(&control, JobEnd::Stopped(StopCause::Cancelled));
    "report"
}

/// The last event, with its payload.
fn last(control: &RunControl) -> Value {
    let events = control.events().after(0).expect("events");
    serde_json::to_value(events.last().expect("an event")).expect("JSON")
}

/// A runner that polls every second and confirms what it got.
fn runner(control: &Arc<RunControl>) -> tokio::task::JoinHandle<()> {
    let control = Arc::clone(control);
    tokio::spawn(async move {
        let mut seq = 0;
        loop {
            seq += control.poll(seq).expect("poll").events.len() as u64;
            sleep(SECOND).await;
        }
    })
}

#[tokio::test(start_paused = true)]
async fn a_stop_cancels_the_job_and_gives_its_reason() {
    for (reason, code) in [
        (Reason::Kill, "kill"),
        (Reason::Budget, "budget"),
        (Reason::Duration, "duration"),
        (Reason::Iterations, "iterations"),
        (Reason::Loop, "loop"),
        (Reason::InterceptorDenied, "interceptor_denied"),
    ] {
        let (_folder, control) = a_run();
        let running = {
            let control = Arc::clone(&control);
            tokio::spawn(async move { control.run(job(Arc::clone(&control))).await })
        };
        sleep(SECOND).await;
        assert_eq!(control.poll(0).expect("poll").state, State::Running);
        control.stop(reason);
        // The first reason is the one that counts.
        control.stop(Reason::Kill);
        control.stop(Reason::Budget);
        assert_eq!(control.poll(0).expect("poll").state, State::Stopping);
        let report = running.await.expect("joined").expect("events");
        assert_eq!(report, Some("report"));
        let event = last(&control);
        assert_eq!(event["type"], "agent_stopped");
        assert_eq!(event["payload"]["reason"], code);
    }
}

#[tokio::test(start_paused = true)]
async fn a_limit_of_the_contract_that_came_first_keeps_its_reason() {
    let (_folder, control) = a_run();
    control.observe(&JobEvent::Started).expect("started");
    control.time_is_up();
    assert_eq!(control.poll(0).expect("poll").state, State::Stopping);
    control.stop(Reason::Kill);
    ended(&control, JobEnd::Stopped(StopCause::Duration));
    assert_eq!(last(&control)["payload"]["reason"], "duration");
}

/// The API stays open until the last event is confirmed and the result taken, in any order.
#[tokio::test(start_paused = true)]
async fn the_engine_waits_for_the_runner_to_have_all() {
    for result_first in [true, false] {
        let (_folder, control) = a_run();
        control.observe(&JobEvent::Started).expect("started");
        ended(&control, JobEnd::Finished);
        assert_eq!(
            control.poll(0).expect("poll").state,
            State::Running,
            "the result is not ready yet"
        );
        let waiting = {
            let control = Arc::clone(&control);
            tokio::spawn(async move { control.hand_over().await })
        };
        sleep(SECOND).await;
        let polled = control.poll(0).expect("poll");
        assert_eq!((polled.state, polled.events.len()), (State::Finished, 3));
        control.poll(2).expect("poll");
        let take = || control.result_taken();
        let confirm = || drop(control.poll(3).expect("poll"));
        if result_first {
            take()
        } else {
            confirm()
        }
        sleep(60 * SECOND).await;
        assert!(!waiting.is_finished(), "half is missing");
        if result_first {
            confirm()
        } else {
            take()
        }
        let release = timeout(SECOND, waiting).await.expect("released");
        assert_eq!(release.expect("joined").expect("events"), Release::Done);
    }
}

#[tokio::test(start_paused = true)]
async fn without_a_poll_the_work_is_stopped_after_two_minutes() {
    let (_folder, control) = a_run();
    let started = Instant::now();
    let report = control
        .run(job(Arc::clone(&control)))
        .await
        .expect("events");
    assert_eq!(report, Some("report"));
    assert_eq!(started.elapsed().as_secs(), 120 + 3);
    let event = last(&control);
    assert_eq!(event["type"], "agent_stopped");
    assert_eq!(event["payload"]["reason"], "kill");
    // It exits at once; the event stays in the queue for the runner to read.
    let release = control.hand_over().await.expect("events");
    assert_eq!(release, Release::RunnerLost);
    assert_eq!(started.elapsed().as_secs(), 120 + 3);
}

#[tokio::test(start_paused = true)]
async fn polls_keep_the_engine_at_work() {
    let (_folder, control) = a_run();
    let runner = runner(&control);
    let job = control.run(job(Arc::clone(&control)));
    assert!(timeout(HOUR, job).await.is_err(), "still at work");
    runner.abort();
}

/// Only `poll` shows that the runner is there, and a stop does not end the count.
#[tokio::test(start_paused = true)]
async fn a_runner_that_goes_while_the_engine_stops_or_waits_is_noticed() {
    let (_folder, control) = a_run();
    control.stop(Reason::Budget);
    let started = Instant::now();
    let report = control.run(pending::<()>()).await.expect("events");
    assert_eq!(report, None, "a job that does not end is given up");
    assert_eq!(started.elapsed().as_secs(), 120 + 30);
    assert_eq!(
        last(&control)["payload"],
        json!({"reason": "budget", "method": "graceful"}),
        "its total is not known"
    );

    let (_folder, control) = a_run();
    ended(&control, JobEnd::Finished);
    let started = Instant::now();
    control.result_taken();
    let release = control.hand_over().await.expect("events");
    assert_eq!(release, Release::RunnerLost);
    assert_eq!(started.elapsed().as_secs(), 120);
}

/// A job can break before it tells anything, as when its ledger does not open.
#[tokio::test(start_paused = true)]
async fn a_job_that_ends_without_a_word_still_has_a_last_event() {
    let (_folder, control) = a_run();
    control.run(async {}).await.expect("events");
    let event = last(&control);
    assert_eq!(event["type"], "agent_failed");
    // Nobody knows what it spent: no total, and never 0 (ADR-C09 D2).
    assert_eq!(event["payload"], json!({"reason": "engine_error"}));
}

#[tokio::test(start_paused = true)]
async fn a_poll_that_confirms_what_was_never_sent_is_refused() {
    let (_folder, control) = a_run();
    let refused = control.poll(7);
    assert!(matches!(refused, Err(EventsError::UnknownSeq(7))));
}

/// D7: each poll has all the job did so far, so the runner sees that it still moves.
#[tokio::test]
async fn a_poll_tells_what_the_job_did_since_the_start() {
    let (_folder, control) = a_run();
    let progress = || {
        let polled = control.poll(0).expect("poll");
        serde_json::to_value(polled.progress).expect("JSON")
    };
    let counts = |model_calls, tool_calls, gate_steps| json!({"model_calls": model_calls, "tool_calls": tool_calls, "gate_steps": gate_steps});
    assert_eq!(progress(), counts(0, 0, 0));
    for (model_calls, tool_calls, gate_steps) in [(1, 0, 0), (0, 3, 0), (1, 0, 11)] {
        control.counted(JobCounts {
            model_calls,
            tool_calls,
            gate_steps,
        });
    }
    assert_eq!(progress(), counts(2, 3, 11));
}
