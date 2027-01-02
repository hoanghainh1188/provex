//! Commands of the repo that someone else runs (ADR-C05 D2). In `governed`
//! mode the engine has no Docker: it asks for a step, which runs on a copy of
//! the tree, and gets back how it ended and what it printed. The gate, the
//! formatter and `run_tests` all ask through [`StepRunner`]; with one, none
//! of them starts a process or a container.

use std::fmt;
use std::fs::File;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

use crate::GateError;
use crate::command::{CancelToken, Exit, Ran, TELEMETRY_OFF, TRUNCATED};

/// The tree a step works on.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StepSource<'a> {
    /// The change as it is now.
    Patch,
    /// The base revision, as the folder given holds it.
    Base(&'a Path),
}

/// One command of the profile.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct StepCommand {
    /// Where it runs, from the root of the tree; `""` is the root.
    pub folder: String,
    pub argv: Vec<String>,
    pub env: Vec<(String, String)>,
    pub timeout: Duration,
    /// A file to give back as the step left it, from the root of the tree.
    pub read_back: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StepEnd {
    Exited(i32),
    TimedOut,
    OutOfMemory,
    Cancelled,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct StepOutput {
    pub end: StepEnd,
    /// stdout and stderr together.
    pub output: String,
    /// Only the end of the output is there.
    pub truncated: bool,
    /// The text of [`StepCommand::read_back`]; `None` when it is no regular
    /// UTF-8 file of a source file's size.
    pub file: Option<String>,
}

/// Runs one step at a time. An error says that the step did not run, which is
/// no result of the patch.
pub trait StepRunner: fmt::Debug + Send + Sync {
    fn run(
        &self,
        source: StepSource<'_>,
        command: &StepCommand,
        cancel: &CancelToken,
    ) -> Result<StepOutput, GateError>;
}

/// The steps of a gate run.
#[derive(Debug, Clone)]
pub struct Steps {
    pub runner: Arc<dyn StepRunner>,
    /// The tree the steps on [`StepSource::Patch`] leave their files in.
    /// What is there is the work of untrusted code.
    pub results: PathBuf,
}

/// Runs `command` and writes its output to `log`, as [`crate::Runner`] does.
pub fn run_step(
    steps: &dyn StepRunner,
    source: StepSource<'_>,
    command: &StepCommand,
    log: &Path,
    cancel: &CancelToken,
) -> Result<Ran, GateError> {
    let started = Instant::now();
    let mut file = File::create(log).map_err(|e| GateError::io(log, &e))?;
    let out = steps.run(source, command, cancel)?;
    let mut text = format!("$ {}\n", command.argv.join(" "));
    if out.truncated {
        text.push_str(TRUNCATED);
        text.push_str(" only the end is here\n");
    }
    text.push_str(&out.output);
    file.write_all(text.as_bytes())
        .map_err(|e| GateError::io(log, &e))?;
    let exit = match out.end {
        // Whatever it exited with: what was lost may say otherwise.
        StepEnd::Exited(_) if out.truncated => Exit::Truncated,
        StepEnd::Exited(code) => Exit::Code(code),
        StepEnd::TimedOut => Exit::TimedOut,
        StepEnd::OutOfMemory => Exit::OutOfMemory { limit_mb: None },
        StepEnd::Cancelled => Exit::Cancelled,
    };
    Ok(Ran {
        exit,
        duration: started.elapsed(),
        log: log.to_path_buf(),
    })
}

/// `env`, then what every command of the gate gets ([`TELEMETRY_OFF`]).
pub fn step_env(env: &[(String, String)]) -> Vec<(String, String)> {
    let fixed = TELEMETRY_OFF
        .iter()
        .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()));
    env.iter().cloned().chain(fixed).collect()
}

/// `folder` of `root`, when no part of it is a symlink: code that ran there
/// may have put one in its place.
pub(crate) fn real_folder(root: &Path, folder: &str) -> Option<PathBuf> {
    let mut path = root.to_path_buf();
    for name in Path::new(folder).components() {
        path.push(name);
        let real = std::fs::symlink_metadata(&path).is_ok_and(|m| m.is_dir());
        if !real {
            return None;
        }
    }
    Some(path)
}
