//! The Engine API (ADR-C05 D3): the HTTP server the runner calls, one run long.
//!
//! Errors are status codes without a body, and nothing of a request is logged: the bodies hold
//! client data.

use std::fmt;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, OnceLock, PoisonError};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use aegis_lang::{LangError, Language, Profiles};
use axum::Router;
use axum::body::{Body, HttpBody};
use axum::extract::{Request, State};
use axum::http::{HeaderMap, Method, StatusCode, header};
use axum::response::{IntoResponse, Response};
use http_body_util::{BodyExt, LengthLimitError, Limited};
use provex_contract::{
    Code, Count, ENGINE_API_VERSION, EngineApiBody, ParseError, PollResponse, PollResponseState,
    Progress, RunEvent, RunResult, RunResultOutcome, StartRequest, TextBlock, parse_poll_request,
    parse_start_request, parse_step_result, parse_stop_request,
};
use serde::Serialize;
use subtle::ConstantTimeEq;
use tokio::net::TcpListener;
use tokio::sync::oneshot;
use tokio::time::timeout;
use tokio_util::sync::CancellationToken;

use crate::{
    AcceptedContract, Enforced, EventsError, RejectReason, Release, RunControl, RunEvents, RunIds,
    StepImage, StepImages, Steps, accept_start, enforce,
};

const SESSION_KEY_HEADER: &str = "x-session-api-key";
const EVENT_QUEUE: &str = "events.jsonl";
/// How long the engine waits for `start` once it is ready.
const START_WAIT: Duration = Duration::from_secs(60);
/// How long open connections may take to end at the exit. Others than the runner can open one.
const DRAIN: Duration = Duration::from_secs(5);

/// The key every call needs but the health check. `{:?}` does not show it.
#[derive(Clone)]
pub struct SessionKey(String);

impl SessionKey {
    /// `None` when it has not the form of a key the runner makes.
    pub fn parse(text: &str) -> Option<Self> {
        let is_key_byte = |b: u8| b.is_ascii_alphanumeric() || b == b'_' || b == b'-';
        ((32..=128).contains(&text.len()) && text.bytes().all(is_key_byte))
            .then(|| Self(text.to_owned()))
    }

    /// In constant time; only the length can be told from it.
    fn is_in(&self, headers: &HeaderMap) -> bool {
        headers
            .get(SESSION_KEY_HEADER)
            .is_some_and(|given| given.as_bytes().ct_eq(self.0.as_bytes()).into())
    }
}

impl fmt::Debug for SessionKey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("SessionKey(hidden)")
    }
}

#[derive(Debug)]
pub struct ServeConfig {
    pub session_key: SessionKey,
    /// The clone of the repository.
    pub workspace: PathBuf,
    /// The folder of the state volume: the event queue is there.
    pub state: PathBuf,
    /// What the steps can run in.
    pub step_images: StepImages,
}

/// A run whose contract is accepted and can be enforced.
pub struct Job {
    pub start: StartRequest,
    pub contract: AcceptedContract,
    /// The only tools the model gets.
    pub tools: Vec<&'static str>,
    pub language: Language,
    /// The image of the steps, for that language.
    pub image: StepImage,
    /// Stops the job, and takes what it tells.
    pub control: Arc<RunControl>,
    /// Where the job has its steps run.
    pub steps: Arc<Steps>,
}

/// Why the engine ended.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Served {
    /// The runner has every event and the result.
    Done,
    /// The runner did not poll any more.
    RunnerLost,
    /// No `start` came.
    NoStart,
}

/// Why the engine cannot serve the run. Never quotes a request.
#[derive(Debug, thiserror::Error)]
pub enum ServeError {
    #[error("the language profiles: {0}")]
    Profiles(#[from] LangError),
    #[error(transparent)]
    Events(#[from] EventsError),
    #[error("the workspace: {0}")]
    Workspace(#[source] std::io::Error),
    #[error("the clock is out of range")]
    Clock,
    #[error("a part of the engine broke")]
    Broken,
}

/// Serves one run on `listener`, and returns when the engine may exit. `job` does the work of an
/// accepted contract and returns its report. How the run ended is in its events alone: a job that
/// ends without a last event failed.
pub async fn serve<F>(
    listener: TcpListener,
    config: ServeConfig,
    job: impl FnOnce(Job) -> F,
) -> Result<Served, ServeError>
where
    F: Future<Output = Option<TextBlock>>,
{
    let profiles = Profiles::builtin()?;
    let (begin, begun) = oneshot::channel();
    let api = Arc::new(Api {
        session_key: config.session_key.clone(),
        begin: Mutex::new(Some(begin)),
        session: OnceLock::new(),
    });
    let router = Router::new().fallback(answer).with_state(Arc::clone(&api));
    let closing = CancellationToken::new();
    // Also closes the API when this future is dropped or fails.
    let close = closing.clone().drop_guard();
    let server = tokio::spawn(
        axum::serve(listener, router)
            .with_graceful_shutdown(closing.cancelled_owned())
            .into_future(),
    );
    let served = match timeout(START_WAIT, begun).await {
        Err(_) => Ok(Served::NoStart),
        Ok(Err(_)) => Err(ServeError::Broken),
        Ok(Ok(begin)) => run(&api, begin, config, profiles, job).await,
    };
    drop(close);
    // Its answers are on their way; what is still open then goes with the process.
    let _ = timeout(DRAIN, server).await;
    served
}

/// The run, from the receipt of `start` until the runner has all of it.
async fn run<F>(
    api: &Api,
    begin: Begin,
    config: ServeConfig,
    profiles: Profiles,
    job: impl FnOnce(Job) -> F,
) -> Result<Served, ServeError>
where
    F: Future<Output = Option<TextBlock>>,
{
    let Begin { start, received } = begin;
    // An error drops `received`, which is the answer to the runner.
    let Opened {
        start,
        events,
        verdict,
    } = blocking(move || open(start, &config, &profiles)).await??;
    let session = Arc::new(Session {
        control: Arc::new(RunControl::new(events)),
        steps: Arc::default(),
        result: OnceLock::new(),
    });
    let control = &session.control;
    api.session
        .set(Arc::clone(&session))
        .map_err(|_| ServeError::Broken)?;
    // The runner may be gone already; then its silence ends the run.
    let _ = received.send(());
    let report = match verdict {
        None => None,
        Some(Verdict {
            contract,
            enforced: Enforced { tools, language },
            image,
        }) => {
            let job = job(Job {
                start,
                contract,
                tools,
                language,
                image,
                control: Arc::clone(control),
                steps: Arc::clone(&session.steps),
            });
            control.run(job).await?.flatten()
        }
    };
    let last = control.events().last()?.ok_or(ServeError::Broken)?;
    let result = run_result(&last, report).ok_or(ServeError::Broken)?;
    session.result.set(result).map_err(|_| ServeError::Broken)?;
    Ok(match control.hand_over().await? {
        Release::Done => Served::Done,
        Release::RunnerLost => Served::RunnerLost,
    })
}

struct Opened {
    start: StartRequest,
    events: Arc<RunEvents>,
    /// `None`: there is nothing to run, and the last event is written.
    verdict: Option<Verdict>,
}

/// A contract the engine takes, and what it runs it with.
struct Verdict {
    contract: AcceptedContract,
    enforced: Enforced,
    image: StepImage,
}

/// Opens the queue and writes the verdict on the contract there.
fn open(
    start: StartRequest,
    config: &ServeConfig,
    profiles: &Profiles,
) -> Result<Opened, ServeError> {
    let events = RunEvents::open(&config.state.join(EVENT_QUEUE), RunIds::from(&start))?;
    // The engine came back after a crash, and the run had ended.
    let verdict = if events.is_over()? {
        None
    } else {
        match check(&start, now_ms()?, config, profiles)? {
            Ok(verdict) => {
                events.accepted(&verdict.contract)?;
                Some(verdict)
            }
            Err(reason) => {
                events.rejected(reason)?;
                None
            }
        }
    };
    Ok(Opened {
        start,
        events: Arc::new(events),
        verdict,
    })
}

fn check(
    start: &StartRequest,
    now_ms: i64,
    config: &ServeConfig,
    profiles: &Profiles,
) -> Result<Result<Verdict, RejectReason>, ServeError> {
    let contract = match accept_start(start, now_ms) {
        Ok(accepted) => accepted,
        Err(reason) => return Ok(Err(reason)),
    };
    let enforced =
        enforce(contract.contract(), &config.workspace, profiles).map_err(ServeError::Workspace)?;
    let enforced = match enforced {
        Ok(enforced) => enforced,
        Err(reason) => return Ok(Err(reason)),
    };
    // Without an image for its language no step of the run could start.
    Ok(
        match config.step_images.of(profiles.get(enforced.language)?) {
            Some(image) => Ok(Verdict {
                contract,
                enforced,
                image: image.clone(),
            }),
            None => Err(RejectReason::FolderNotEnforceable),
        },
    )
}

fn now_ms() -> Result<i64, ServeError> {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| ServeError::Clock)?;
    i64::try_from(now.as_millis()).map_err(|_| ServeError::Clock)
}

async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> T + Send + 'static,
) -> Result<T, ServeError> {
    tokio::task::spawn_blocking(work)
        .await
        .map_err(|_| ServeError::Broken)
}

/// The result of a run with this last event, so that the two never differ.
fn run_result(last: &RunEvent, report: Option<TextBlock>) -> Option<RunResult> {
    let (outcome, reason) = match last {
        RunEvent::ContractRejected { payload, .. } => {
            (RunResultOutcome::Refused, Some(payload.reason.to_string()))
        }
        RunEvent::AgentStopped { payload, .. } => {
            (RunResultOutcome::Stopped, Some(payload.reason.to_string()))
        }
        RunEvent::AgentFailed { payload, .. } => {
            (RunResultOutcome::Failed, Some(payload.reason.to_string()))
        }
        RunEvent::AgentFinished { .. } => (RunResultOutcome::Succeeded, None),
        _ => return None,
    };
    Some(RunResult {
        api_version: api_version()?,
        outcome,
        reason: reason.map(Code::try_from).transpose().ok()?,
        report,
    })
}

fn api_version<T: TryFrom<i64>>() -> Option<T> {
    T::try_from(i64::try_from(ENGINE_API_VERSION).ok()?).ok()
}

/// What the calls share.
struct Api {
    session_key: SessionKey,
    /// Where the one `start` goes; gone once it came.
    begin: Mutex<Option<oneshot::Sender<Begin>>>,
    /// Set once the verdict on the contract is written.
    session: OnceLock<Arc<Session>>,
}

/// `start`, and where to say that the engine took it. Dropped without a word, it did not.
struct Begin {
    start: StartRequest,
    received: oneshot::Sender<()>,
}

struct Session {
    control: Arc<RunControl>,
    steps: Arc<Steps>,
    result: OnceLock<RunResult>,
}

/// A call that fails is a status and nothing else.
type Answer = Result<Response, StatusCode>;

/// Every call: first the key, also for a path or a method the API does not have.
async fn answer(State(api): State<Arc<Api>>, request: Request) -> Response {
    let (head, body) = request.into_parts();
    let path = head.uri.path();
    if head.method == Method::GET && path == "/health" {
        return StatusCode::NO_CONTENT.into_response();
    }
    let answer = if api.session_key.is_in(&head.headers) {
        match (head.method.as_str(), path) {
            ("POST", "/v1/start") => api.start(body).await,
            ("POST", "/v1/poll") => api.poll(body).await,
            ("POST", "/v1/step-result") => api.step_result(body).await,
            ("POST", "/v1/stop") => api.stop(body).await,
            ("GET", "/v1/result") => api.result(),
            _ => Err(StatusCode::NOT_FOUND),
        }
    } else {
        Err(StatusCode::UNAUTHORIZED)
    };
    answer.unwrap_or_else(IntoResponse::into_response)
}

impl Api {
    async fn start(&self, body: Body) -> Answer {
        let start = read(body, EngineApiBody::StartRequest, parse_start_request).await?;
        let begin = self
            .begin
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .take()
            .ok_or(StatusCode::CONFLICT)?;
        let (received, taken) = oneshot::channel();
        begin
            .send(Begin { start, received })
            .map_err(|_| StatusCode::CONFLICT)?;
        taken.await.map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
        Ok(StatusCode::NO_CONTENT.into_response())
    }

    async fn poll(&self, body: Body) -> Answer {
        let poll = read(body, EngineApiBody::PollRequest, parse_poll_request).await?;
        let session = self.session()?;
        let last_seq = u64::try_from(*poll.last_seq).map_err(|_| StatusCode::BAD_REQUEST)?;
        let polled = session
            .control
            .poll(last_seq)
            .map_err(|error| match error {
                EventsError::UnknownSeq(_) => StatusCode::CONFLICT,
                _ => StatusCode::INTERNAL_SERVER_ERROR,
            })?;
        let step = match polled.state {
            PollResponseState::Running => session.steps.pending(),
            PollResponseState::Stopping | PollResponseState::Finished => None,
        };
        json(&PollResponse {
            api_version: api_version().ok_or(StatusCode::INTERNAL_SERVER_ERROR)?,
            events: polled.events,
            // No job counts yet (#119).
            progress: Progress {
                gate_steps: Count(0),
                model_calls: Count(0),
                tool_calls: Count(0),
            },
            state: polled.state,
            step,
        })
    }

    async fn step_result(&self, body: Body) -> Answer {
        let result = read(body, EngineApiBody::StepResult, parse_step_result).await?;
        self.session()?
            .steps
            .answer(result)
            .map_err(|_| StatusCode::CONFLICT)?;
        Ok(StatusCode::NO_CONTENT.into_response())
    }

    async fn stop(&self, body: Body) -> Answer {
        let stop = read(body, EngineApiBody::StopRequest, parse_stop_request).await?;
        self.session()?.control.stop(stop.reason);
        Ok(StatusCode::NO_CONTENT.into_response())
    }

    fn result(&self) -> Answer {
        let session = self.session()?;
        let answer = json(session.result.get().ok_or(StatusCode::CONFLICT)?)?;
        session.control.result_taken();
        Ok(answer)
    }

    /// 409 until the engine took the run.
    fn session(&self) -> Result<&Session, StatusCode> {
        self.session
            .get()
            .map(Arc::as_ref)
            .ok_or(StatusCode::CONFLICT)
    }
}

/// Reads a body, never past its limit, and parses it.
async fn read<T>(
    body: Body,
    kind: EngineApiBody,
    parse: fn(&[u8]) -> Result<T, ParseError>,
) -> Result<T, StatusCode> {
    let limit = kind.max_bytes();
    // The length it announces, if it does.
    if body.size_hint().lower() > limit as u64 {
        return Err(StatusCode::PAYLOAD_TOO_LARGE);
    }
    let bytes = Limited::new(body, limit)
        .collect()
        .await
        .map_err(|error| {
            if error.is::<LengthLimitError>() {
                StatusCode::PAYLOAD_TOO_LARGE
            } else {
                StatusCode::BAD_REQUEST
            }
        })?
        .to_bytes();
    parse(&bytes).map_err(|_| StatusCode::BAD_REQUEST)
}

fn json(body: &impl Serialize) -> Answer {
    let bytes = serde_json::to_vec(body).map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    Ok(([(header::CONTENT_TYPE, "application/json")], bytes).into_response())
}
