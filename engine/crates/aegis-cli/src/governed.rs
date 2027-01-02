//! `--mode governed` (ADR-C04): the job comes from a signed Run Contract and
//! from nothing else. `serve` takes it from the runner, `run` checks a file.

use std::fs::File;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::str::FromStr;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use aegis_lifecycle::{GovernedFolders, run_governed_job};
use provex_contract::TextBlock;
use provex_governed::{
    Job, MAX_ENVELOPE_BYTES, SESSION_KEY_ENV, ServeConfig, Served, SessionKey, StepImages,
    VerifyingKeys, accept, serve,
};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::time::timeout;

use crate::Args;

/// The port and folders the runner expects in the engine's container
/// (ADR-C05 D3).
pub const PORT: u16 = 8000;
const WORKSPACE: &str = "/workspace";
const STATE: &str = "/state";
/// Written when the image is built (`engine/docker/engine/Dockerfile`).
const STEP_IMAGES: &str = "/etc/provex/step-images.json";
const HEALTH_WAIT: Duration = Duration::from_secs(2);

/// Where jobs come from.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum Mode {
    /// The engine's own intake: issues, sets, advisories.
    #[default]
    Standalone,
    /// A signed Run Contract.
    Governed,
}

impl FromStr for Mode {
    type Err = String;

    fn from_str(text: &str) -> Result<Self, String> {
        match text {
            "standalone" => Ok(Self::Standalone),
            "governed" => Ok(Self::Governed),
            _ => Err(format!("--mode is standalone or governed, not `{text}`")),
        }
    }
}

/// What a governed run reads.
#[derive(Debug, PartialEq)]
pub struct Files {
    contract: PathBuf,
    keys: PathBuf,
}

/// The files of a governed run, or `None` in standalone mode. The engine's own
/// intake is off in governed mode, so any other flag is an error.
pub fn files(args: &Args) -> Result<Option<Files>, String> {
    if args.mode == Mode::Standalone {
        if args.contract.is_some() || args.contract_keys.is_some() {
            return Err("--contract and --contract-keys need --mode governed".into());
        }
        return Ok(None);
    }
    if args.command != "run" {
        return Err("--mode governed is for `aegis-local run`".into());
    }
    let only_governed = Args {
        command: args.command.clone(),
        mode: args.mode,
        contract: args.contract.clone(),
        contract_keys: args.contract_keys.clone(),
        ..Args::default()
    };
    if *args != only_governed {
        return Err("--mode governed takes only --contract and --contract-keys".into());
    }
    let need = |file: &Option<PathBuf>, flag: &str| {
        file.clone().ok_or_else(|| format!("{flag} is required"))
    };
    Ok(Some(Files {
        contract: need(&args.contract, "--contract")?,
        keys: need(&args.contract_keys, "--contract-keys")?,
    }))
}

/// Whether the command is `serve`, which takes `--mode governed` and nothing
/// else: the rest comes with the run.
pub fn is_serve(args: &Args) -> Result<bool, String> {
    if args.command != "serve" {
        return Ok(false);
    }
    let only_serve = Args {
        command: args.command.clone(),
        mode: Mode::Governed,
        ..Args::default()
    };
    if *args == only_serve {
        Ok(true)
    } else {
        Err("`aegis-local serve` takes --mode governed and nothing else".into())
    }
}

/// Whether the command is `health`, which takes nothing.
pub fn is_health(args: &Args) -> Result<bool, String> {
    if args.command != "health" {
        return Ok(false);
    }
    let only_health = Args {
        command: args.command.clone(),
        ..Args::default()
    };
    if *args == only_health {
        Ok(true)
    } else {
        Err("`aegis-local health` takes no flag".into())
    }
}

/// The health check of the image, which has no other program for it: whether
/// the engine of this container answers that it is ready.
pub async fn is_ready(port: u16) -> bool {
    timeout(HEALTH_WAIT, status_line(port))
        .await
        .is_ok_and(|line| line.is_ok_and(|line| line == *b"HTTP/1.1 204"))
}

async fn status_line(port: u16) -> std::io::Result<[u8; 12]> {
    let mut stream = TcpStream::connect(("127.0.0.1", port)).await?;
    stream
        .write_all(b"GET /health HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n")
        .await?;
    let mut line = [0; 12];
    stream.read_exact(&mut line).await?;
    Ok(line)
}

/// Serves the Engine API for one run. `true` when the runner has all of it.
pub async fn serve_run() -> Result<bool, String> {
    let session_key = std::env::var(SESSION_KEY_ENV)
        .ok()
        .and_then(|key| SessionKey::parse(&key))
        .ok_or_else(|| format!("{SESSION_KEY_ENV} is missing or is no session key"))?;
    let step_images = step_images(Path::new(STEP_IMAGES))?;
    let listener = TcpListener::bind(("0.0.0.0", PORT))
        .await
        .map_err(|e| format!("cannot listen on port {PORT}: {e}"))?;
    let config = ServeConfig {
        session_key,
        workspace: WORKSPACE.into(),
        state: STATE.into(),
        step_images,
    };
    match serve(listener, config, work).await {
        Ok(Served::Done) => Ok(true),
        Ok(Served::RunnerLost) => Err("the runner is lost".into()),
        Ok(Served::NoStart) => Err("no start came".into()),
        Err(e) => Err(e.to_string()),
    }
}

/// The job of the accepted contract. One that could not start ends as failed.
async fn work(job: Job) -> Option<TextBlock> {
    let folders = GovernedFolders {
        workspace: WORKSPACE.into(),
        state: STATE.into(),
        aci_bin: None,
    };
    run_governed_job(job, folders).await.unwrap_or_else(|e| {
        eprintln!(
            "aegis-local: the job broke: {}",
            e.to_string().escape_debug()
        );
        None
    })
}

fn step_images(file: &Path) -> Result<StepImages, String> {
    let json = std::fs::read(file).map_err(|e| format!("cannot read {}: {e}", file.display()))?;
    StepImages::from_json(&json).map_err(|e| format!("{}: {e}", file.display()))
}

/// Checks the contract and prints the verdict; `true` when it is accepted.
/// It starts no job: that is for the runner, over the Engine API.
pub fn run(files: &Files) -> Result<bool, String> {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| "the clock is before 1970")?;
    let now_ms = i64::try_from(now.as_millis()).map_err(|_| "the clock is too far ahead")?;
    let verdict = check(files, now_ms)?;
    println!("{}", verdict.line);
    Ok(verdict.accepted)
}

#[derive(Debug, PartialEq)]
struct Verdict {
    accepted: bool,
    /// Codes and limits only, never other content of the contract.
    line: String,
}

/// An error is a file the operator must fix; a refused contract is a verdict.
fn check(files: &Files, now_ms: i64) -> Result<Verdict, String> {
    let keys = VerifyingKeys::from_json(&read(&files.keys)?)
        .map_err(|e| format!("{}: {e}", files.keys.display()))?;
    Ok(match accept(&read(&files.contract)?, &keys, now_ms) {
        Ok(accepted) => {
            let c = accepted.contract();
            Verdict {
                accepted: true,
                line: format!(
                    "contract_accepted\tmax_budget_usd={}\tmax_iterations={}\t\
                     max_duration_min={}\tloop_threshold={}",
                    c.max_budget_usd.as_str(),
                    c.max_iterations.get(),
                    c.max_duration_min.get(),
                    c.loop_threshold.get()
                ),
            }
        }
        Err(reason) => Verdict {
            accepted: false,
            line: format!("contract_rejected\t{reason}"),
        },
    })
}

/// The file, up to one byte over the largest envelope: enough for `accept` to
/// see that it is too long.
fn read(path: &Path) -> Result<Vec<u8>, String> {
    let mut bytes = Vec::new();
    File::open(path)
        .and_then(|file| {
            file.take(MAX_ENVELOPE_BYTES as u64 + 1)
                .read_to_end(&mut bytes)
        })
        .map_err(|e| format!("cannot read {}: {e}", path.display()))?;
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use aws_lc_rs::signature::{Ed25519KeyPair, KeyPair};
    use base64::Engine as _;
    use base64::engine::general_purpose::STANDARD;

    use super::*;

    fn parse(argv: &[&str]) -> Result<Args, String> {
        crate::parse_args(argv.iter().map(|s| s.to_string()))
    }

    fn files_of(argv: &[&str]) -> Result<Option<Files>, String> {
        files(&parse(argv)?)
    }

    const GOVERNED: [&str; 7] = [
        "run",
        "--mode",
        "governed",
        "--contract",
        "c.json",
        "--contract-keys",
        "k.json",
    ];

    #[test]
    fn standalone_is_the_default() {
        assert_eq!(parse(&["run"]).unwrap().mode, Mode::Standalone);
        assert_eq!(files_of(&["run", "--issue", "a/b#1"]), Ok(None));
        assert_eq!(files_of(&["batch", "--mode", "standalone"]), Ok(None));
        assert!(parse(&["run", "--mode", "other"]).is_err());
    }

    #[test]
    fn a_governed_run_takes_its_two_files() {
        let files = files_of(&GOVERNED).unwrap().unwrap();
        assert_eq!(files.contract, Path::new("c.json"));
        assert_eq!(files.keys, Path::new("k.json"));
        for missing in [&GOVERNED[..3], &GOVERNED[..5]] {
            assert!(files_of(missing).is_err(), "{missing:?}");
        }
    }

    /// The engine's own intake is off: a flag of it is an error, not ignored.
    #[test]
    fn a_governed_run_takes_nothing_else() {
        for more in [
            &["--issue", "a/b#1"][..],
            &["--issue-file", "i.md"],
            &["--id", "x"],
            &["--issues", "list.txt"],
            &["--config", "c.toml"],
            &["--only", "x"],
            &["--replay"],
            &["--no-pr"],
            &["--package", "x"],
            &["--verdict", "accepted"],
            &["--no-sandbox"],
        ] {
            let argv: Vec<_> = GOVERNED.iter().chain(more).copied().collect();
            let error = files_of(&argv).unwrap_err();
            assert!(error.contains("only --contract"), "{more:?}: {error}");
        }
        for command in ["batch", "eval", "inject", "cve", "review", "report"] {
            let argv: Vec<_> = [command].iter().chain(&GOVERNED[1..]).copied().collect();
            assert!(files_of(&argv).is_err(), "{command}");
        }
    }

    #[test]
    fn serve_takes_the_governed_mode_and_nothing_else() {
        let is_serve = |argv: &[&str]| is_serve(&parse(argv).unwrap());
        assert_eq!(is_serve(&["serve", "--mode", "governed"]), Ok(true));
        assert_eq!(is_serve(&GOVERNED), Ok(false));
        for argv in [
            &["serve"][..],
            &["serve", "--mode", "standalone"],
            &["serve", "--mode", "governed", "--contract", "c.json"],
            &["serve", "--mode", "governed", "--config", "c.toml"],
        ] {
            assert!(is_serve(argv).is_err(), "{argv:?}");
        }
    }

    #[test]
    fn health_takes_nothing() {
        let is_health = |argv: &[&str]| is_health(&parse(argv).unwrap());
        assert_eq!(is_health(&["health"]), Ok(true));
        assert_eq!(is_health(&["serve", "--mode", "governed"]), Ok(false));
        assert!(is_health(&["health", "--mode", "governed"]).is_err());
    }

    /// The answer of a server on a port of its own, as the health check sees it.
    async fn ready_with(answer: &'static [u8]) -> bool {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = tokio::spawn(async move {
            let (mut stream, _) = listener.accept().await.unwrap();
            let mut request = [0; 512];
            let read = stream.read(&mut request).await.unwrap();
            assert!(request[..read].starts_with(b"GET /health HTTP/1.1\r\n"));
            stream.write_all(answer).await.unwrap();
        });
        let ready = is_ready(port).await;
        server.await.unwrap();
        ready
    }

    #[tokio::test]
    async fn only_a_204_is_ready() {
        assert!(ready_with(b"HTTP/1.1 204 No Content\r\n\r\n").await);
        assert!(!ready_with(b"HTTP/1.1 503 Service Unavailable\r\n\r\n").await);
        assert!(!ready_with(b"HTTP/1.1").await);
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        drop(listener);
        assert!(!is_ready(port).await, "nobody listens");
    }

    /// An engine that could ask for no step does not start.
    #[test]
    fn a_missing_or_broken_list_of_step_images_is_an_error() {
        let dir = std::env::temp_dir().join(format!("aegis-step-images-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let missing = step_images(&dir.join("missing.json"));
        let file = dir.join("broken.json");
        std::fs::write(&file, "{}").unwrap();
        let broken = step_images(&file);
        std::fs::remove_dir_all(dir).unwrap();
        assert!(missing.unwrap_err().contains("missing.json"));
        assert!(broken.unwrap_err().contains("broken.json"));
    }

    #[test]
    fn a_contract_needs_the_governed_mode() {
        for flag in ["--contract", "--contract-keys"] {
            let error = files_of(&["run", "--issue", "a/b#1", flag, "x.json"]).unwrap_err();
            assert!(error.contains("--mode governed"), "{error}");
        }
    }

    /// A folder with a valid fixture signed for this test, and its keys.
    fn signed(name: &str) -> (PathBuf, Files) {
        let dir = std::env::temp_dir().join(format!("aegis-{name}-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let fixture = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../../contracts/fixtures/valid/contract-dev-knowledge.json");
        let mut contract: serde_json::Value =
            serde_json::from_slice(&std::fs::read(fixture).unwrap()).unwrap();
        // Its own values: CI does not run this test on a change of the fixture alone.
        for (field, value) in [
            ("issued_at", "2026-12-27T08:00:00.000Z".into()),
            ("expires_at", "2026-12-27T10:00:00.000Z".into()),
            ("max_budget_usd", "2.5".into()),
            ("max_iterations", 60.into()),
            ("max_duration_min", 45.into()),
            ("loop_threshold", 5.into()),
        ] {
            contract[field] = value;
        }
        let bytes = serde_json_canonicalizer::to_vec(&contract).unwrap();
        let pair = Ed25519KeyPair::generate().unwrap();
        let signature = STANDARD.encode(pair.sign(&bytes).as_ref());
        let envelope = serde_json::json!({
            "contract": contract, "signature": format!("vault:v3:{signature}")
        });
        let files = Files {
            contract: dir.join("envelope.json"),
            keys: dir.join("keys.json"),
        };
        let envelope = serde_json_canonicalizer::to_vec(&envelope).unwrap();
        std::fs::write(&files.contract, envelope).unwrap();
        let keys = serde_json::json!({ "3": STANDARD.encode(pair.public_key().as_ref()) });
        std::fs::write(&files.keys, keys.to_string()).unwrap();
        (dir, files)
    }

    /// 2026-12-27T09:00:00Z, within the contract's time.
    const NOW_MS: i64 = 1_798_362_000_000;

    #[test]
    fn an_accepted_contract_shows_its_limits() {
        let (dir, files) = signed("governed-accepted");
        let verdict = check(&files, NOW_MS);
        std::fs::remove_dir_all(dir).unwrap();
        assert_eq!(
            verdict.unwrap(),
            Verdict {
                accepted: true,
                line: "contract_accepted\tmax_budget_usd=2.5\tmax_iterations=60\t\
                       max_duration_min=45\tloop_threshold=5"
                    .into(),
            }
        );
    }

    #[test]
    fn a_refused_contract_shows_its_reason_code_only() {
        let (dir, files) = signed("governed-refused");
        let expired = check(&files, NOW_MS + 3_600_000);
        std::fs::write(&files.contract, vec![b' '; MAX_ENVELOPE_BYTES + 10]).unwrap();
        let too_long = check(&files, NOW_MS);
        std::fs::remove_dir_all(dir).unwrap();
        for (verdict, reason) in [(expired, "expired"), (too_long, "malformed")] {
            let verdict = verdict.unwrap();
            assert!(!verdict.accepted);
            assert_eq!(verdict.line, format!("contract_rejected\t{reason}"));
        }
    }

    /// Through the command itself: the clock is real, so the contract is over.
    #[tokio::test]
    async fn the_command_ends_with_the_verdict() {
        let (dir, files) = signed("governed-command");
        let (contract, keys) = (files.contract.to_str(), files.keys.to_str());
        let argv = [
            "run",
            "--mode",
            "governed",
            "--contract",
            contract.unwrap(),
            "--contract-keys",
            keys.unwrap(),
        ];
        let ended = crate::main_inner(parse(&argv).unwrap()).await;
        std::fs::remove_dir_all(dir).unwrap();
        assert_eq!(ended, Ok(false));
    }

    /// The operator's mistakes are errors, not refusals of the contract.
    #[test]
    fn files_that_cannot_be_used_are_errors() {
        let (dir, files) = signed("governed-files");
        let missing = Files {
            contract: dir.join("missing.json"),
            keys: files.keys.clone(),
        };
        let no_contract = check(&missing, NOW_MS);
        std::fs::write(&files.keys, "{}").unwrap();
        let no_key = check(&files, NOW_MS);
        std::fs::remove_dir_all(dir).unwrap();
        assert!(no_key.unwrap_err().contains("keys.json"));
        assert!(no_contract.unwrap_err().contains("missing.json"));
    }
}
