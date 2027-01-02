//! `--mode governed` (ADR-C04): the job comes from a signed Run Contract and
//! from nothing else. `serve` takes it from the runner, `run` checks a file.

use std::fs::File;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::str::FromStr;
use std::time::{SystemTime, UNIX_EPOCH};

use provex_governed::{
    MAX_ENVELOPE_BYTES, ServeConfig, Served, SessionKey, VerifyingKeys, accept, serve,
};
use tokio::net::TcpListener;

use crate::Args;

/// The address and folders the runner expects in the engine's container
/// (ADR-C05 D3).
const ADDRESS: &str = "0.0.0.0:8000";
const WORKSPACE: &str = "/workspace";
const STATE: &str = "/state";
const SESSION_KEY_ENV: &str = "SESSION_API_KEY";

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

/// Serves the Engine API for one run. `true` when the runner has all of it.
pub async fn serve_run() -> Result<bool, String> {
    let session_key = std::env::var(SESSION_KEY_ENV)
        .ok()
        .and_then(|key| SessionKey::parse(&key))
        .ok_or_else(|| format!("{SESSION_KEY_ENV} is missing or is no session key"))?;
    let listener = TcpListener::bind(ADDRESS)
        .await
        .map_err(|e| format!("cannot listen on {ADDRESS}: {e}"))?;
    let config = ServeConfig {
        session_key,
        workspace: WORKSPACE.into(),
        state: STATE.into(),
    };
    // No job yet (#119): an accepted contract ends as failed.
    match serve(listener, config, |_| async { None }).await {
        Ok(Served::Done) => Ok(true),
        Ok(Served::RunnerLost) => Err("the runner is lost".into()),
        Ok(Served::NoStart) => Err("no start came".into()),
        Err(e) => Err(e.to_string()),
    }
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
