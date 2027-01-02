//! A job's environment in `governed` mode (ADR-C05 D2): the change is a
//! worktree only the engine writes to, and every command of the repo is a
//! step of the runner on a copy of it. No Docker here, and no code of the
//! repo in this container.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use aegis_gate::{CancelToken, GateReport, StepEnd, needs_more_than_a_step};
use aegis_lang::{ProfilePart, RepoProfiles};
use aegis_orchestrator::McpServerSpec;
use provex_governed::{RunnerSteps, StepSocket};
use tokio_util::sync::CancellationToken;

use super::GatePolicy;
use super::env::{ExecutionEnv, LocalExecutionEnv};
use super::gating::{AbortOnDrop, CancelOnDrop};
use crate::answer::FinalAnswer;
use crate::error::blocking;
use crate::job::Worktree;
use crate::{LifecycleError, RunConfig};

/// Lines of a failed fetch shown.
const FETCH_LINES: usize = 20;

/// The change is a local worktree; only what runs the repo's commands
/// differs from [`LocalExecutionEnv`].
#[derive(Debug)]
pub(crate) struct GovernedEnv {
    local: LocalExecutionEnv,
    clone: PathBuf,
    start: String,
    steps: Arc<RunnerSteps>,
    /// Where the ACI asks; it goes with the job.
    _socket: StepSocket,
}

impl GovernedEnv {
    /// A fresh worktree of `clone` at `start` in the steps' change folder. It
    /// stays there however the job ends.
    pub(crate) fn create(
        clone: &Path,
        start: &str,
        job_dir: &Path,
        steps: &Arc<RunnerSteps>,
    ) -> Result<Self, LifecycleError> {
        std::fs::create_dir_all(job_dir).map_err(|e| LifecycleError::io(job_dir, &e))?;
        let tree = Worktree::create(clone, start, &steps.change())?.kept();
        let socket = steps.socket();
        Ok(Self {
            local: LocalExecutionEnv::of(tree, job_dir),
            clone: clone.to_owned(),
            start: start.to_owned(),
            steps: Arc::clone(steps),
            _socket: StepSocket::open(socket.clone(), steps.clone())
                .map_err(|e| LifecycleError::io(&socket, &e))?,
        })
    }
}

/// Why the runner's steps cannot run this repo's gate (ADR-C05 D1); a run
/// stops rather than skip a step.
fn unsupported(cfg: &RunConfig, profiles: &RepoProfiles) -> Option<&'static str> {
    if !cfg.repo.sidecars.is_empty() {
        return Some("its tests need a database next to them");
    }
    if profiles.parts().len() > 1 && run_folder(cfg, profiles).is_none() {
        return Some("it has folders with a language of their own");
    }
    needs_more_than_a_step(profiles.root()).then_some("dbt and OpenTofu are not supported")
}

/// The part that is the one folder the contract lets the job work in
/// (`repo_path`): it has the language of the run, as the rest then does.
fn run_folder<'a>(cfg: &RunConfig, profiles: &'a RepoProfiles) -> Option<&'a ProfilePart> {
    let planned = cfg.repo.planned.as_ref()?;
    match profiles.parts() {
        [root, part]
            if part.dir == planned.folder && part.profile.language() == root.profile.language() =>
        {
            Some(part)
        }
        _ => None,
    }
}

impl ExecutionEnv for GovernedEnv {
    fn root(&self) -> &Path {
        self.local.root()
    }

    fn job_dir(&self) -> &Path {
        self.local.job_dir()
    }

    fn tool_servers(
        &self,
        cfg: &RunConfig,
        profiles: &RepoProfiles,
    ) -> Result<Vec<McpServerSpec>, LifecycleError> {
        self.local.tool_servers(cfg, profiles)
    }

    /// Fetches the base's dependencies, and keeps them aside for each gate.
    async fn prepare_parts(
        &self,
        cfg: &RunConfig,
        profiles: &RepoProfiles,
        cancel: &CancellationToken,
    ) -> Result<Option<String>, LifecycleError> {
        if let Some(why) = unsupported(cfg, profiles) {
            return Ok(Some(format!(
                "this repo cannot run in governed mode: {why}"
            )));
        }
        let part = run_folder(cfg, profiles).unwrap_or(&profiles.parts()[0]);
        let folder = part.dir.clone();
        let fetch = match part.profile.fetch.command() {
            Some(command) => Some(command.render(&[])?),
            None => None,
        };
        let stop = CancelToken::new();
        let _stop = CancelOnDrop(stop.clone());
        let _watcher = AbortOnDrop(tokio::spawn({
            let (outer, inner) = (cancel.clone(), stop.clone());
            async move {
                outer.cancelled().await;
                inner.cancel();
            }
        }));
        let steps = Arc::clone(&self.steps);
        let (clone, start) = (self.clone.clone(), self.start.clone());
        let timeout = Duration::from_secs(cfg.run.step_timeout_s);
        blocking(
            "fetching the dependencies",
            move || -> Result<_, LifecycleError> {
                steps.write_base(&clone, &start)?;
                let Some(argv) = fetch else {
                    return Ok(None);
                };
                let ran = steps.fetch(&folder, &argv, timeout, &stop)?;
                if ran.end == StepEnd::Exited(0) && !ran.truncated {
                    steps.keep_dependencies()?;
                    return Ok(None);
                }
                // The job sees its own cancel next, and says so.
                if stop.is_cancelled() {
                    return Ok(None);
                }
                let lines: Vec<&str> = ran.output.lines().collect();
                let tail = &lines[lines.len().saturating_sub(FETCH_LINES)..];
                Ok(Some(format!(
                    "fetching the dependencies failed ({:?}):\n{}",
                    ran.end,
                    tail.join("\n")
                )))
            },
        )
        .await
    }

    async fn run_gate(
        &self,
        cfg: &RunConfig,
        profiles: &RepoProfiles,
        base: &str,
        answer: &FinalAnswer,
        policy: &GatePolicy,
        cancel: &CancellationToken,
    ) -> Result<GateReport, LifecycleError> {
        let steps = Arc::clone(&self.steps);
        blocking("restoring the dependencies", move || {
            steps.restore_dependencies()
        })
        .await?;
        self.local
            .run_gate(cfg, profiles, base, answer, policy, cancel)
            .await
    }

    async fn export_diff(&self, start: &str) -> Result<String, LifecycleError> {
        self.local.export_diff(start).await
    }

    async fn apply_diff(&self, diff: &str) -> Result<(), LifecycleError> {
        self.local.apply_diff(diff).await
    }
}
