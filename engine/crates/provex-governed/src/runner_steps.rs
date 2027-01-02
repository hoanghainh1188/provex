//! The commands of the gate and the ACI as steps of the runner (ADR-C05 D2): on a copy of the
//! change or of the base, never on the change itself.

use std::collections::BTreeMap;
use std::fmt::Display;
use std::io;
use std::num::NonZeroU64;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError, TryLockError};
use std::thread;
use std::time::Duration;

use aegis_gate::{
    CancelToken, GateError, StepCommand, StepEnd, StepOutput, StepRunner, StepSource,
};
use aegis_lang::{MAX_SOURCE_BYTES, Profile};
use provex_contract::{
    EnvVar, ImageDigest, Key, StepId, StepRequest, StepRequestKind, StepRequestTree, StepResult,
    StepResultEnded,
};
use tokio::runtime::Handle;

use crate::Steps;
use crate::trees;

/// The folders of the state volume. The runner mounts `work`, `base` and those of `cache` in a
/// step, and nothing else.
const CHANGE: &str = "change";
const WORK: &str = "work";
const BASE: &str = "base";
const CACHE: &str = "cache";
const DEPS: &str = "deps";
/// The base as git has it.
const SOURCE: &str = "source";
const SOCKET: &str = "aci.sock";

/// Dependencies too, though its profile names it only as a cache.
const NODE_MODULES: &str = "node_modules";

/// How often a wait looks at the cancel signal.
const POLL: Duration = Duration::from_millis(20);

/// The images default to offline; the fetch is the one step that may download.
const ONLINE: [(&str, &str); 3] = [
    ("CARGO_NET_OFFLINE", "false"),
    ("PIP_NO_INDEX", "0"),
    ("UV_OFFLINE", "0"),
];

/// The image of the steps, as the label of the engine's image names it.
#[derive(Clone, Debug)]
pub struct StepImage {
    pub digest: ImageDigest,
    /// The names of its caches. The label has their paths.
    pub caches: Vec<Key>,
}

/// Asks the runner for the steps of one run, and keeps their trees.
#[derive(Debug)]
pub struct RunnerSteps {
    steps: Arc<Steps>,
    runtime: Handle,
    state: PathBuf,
    image: StepImage,
    /// Names of the folders a build or a fetch leaves in the tree.
    kept: Vec<String>,
    /// Those of them that hold dependencies: only the fetch may fill them for a gate.
    dependency_names: Vec<String>,
    /// Held from the sync of a tree until its step is over.
    turn: Mutex<Turn>,
}

#[derive(Debug, Default)]
struct Turn {
    /// A step was cut: its container may still write, so no tree may be touched any more.
    over: bool,
    /// The folders of [`DEPS`], from the root of the tree.
    dependencies: Vec<PathBuf>,
}

impl RunnerSteps {
    /// Creates the folders of `state` the steps mount. `profile` names the folders that builds and
    /// dependencies go to. Needs a tokio runtime, and is then used outside its threads.
    pub fn new(
        steps: Arc<Steps>,
        state: &Path,
        image: StepImage,
        profile: &Profile,
    ) -> io::Result<Self> {
        for tree in [WORK, BASE] {
            trees::make_folder(&state.join(tree))?;
            trees::make_folder(&state.join(tree).join(".git"))?;
        }
        for folder in [CACHE, DEPS, SOURCE] {
            trees::make_folder(&state.join(folder))?;
        }
        for cache in &image.caches {
            trees::make_folder(&state.join(CACHE).join(cache.as_str()))?;
        }
        Ok(Self {
            steps,
            runtime: Handle::current(),
            state: state.to_path_buf(),
            image,
            // A path with more than a name is a cache outside the tree.
            kept: (profile.sandbox.cache_dirs.iter())
                .chain(&profile.dependencies.dirs)
                .filter(|k| !k.contains('/'))
                .cloned()
                .collect(),
            dependency_names: (profile.dependencies.dirs.iter().cloned())
                .chain([NODE_MODULES.to_owned()])
                .collect(),
            turn: Mutex::default(),
        })
    }

    /// Where the change is: only the engine writes there.
    pub fn change(&self) -> PathBuf {
        self.state.join(CHANGE)
    }

    /// Where steps on the change leave their files.
    pub fn results(&self) -> PathBuf {
        self.state.join(WORK)
    }

    /// Where the ACI asks for steps.
    pub fn socket(&self) -> PathBuf {
        self.state.join(SOCKET)
    }

    /// Writes the revision `base` of `repo` for the fetch and for the base's own steps.
    pub fn write_base(&self, repo: &Path, base: &str) -> Result<(), GateError> {
        let source = self.state.join(SOURCE);
        trees::remove(&source)
            .and_then(|()| trees::make_folder(&source))
            .map_err(|e| failed(&e))?;
        aegis_gate::write_revision(repo, base, &source)
    }

    /// Fetches the dependencies of the base: `argv` in `folder`, with the network of the run.
    pub fn fetch(
        &self,
        folder: &str,
        argv: &[String],
        timeout: Duration,
        cancel: &CancelToken,
    ) -> Result<StepOutput, GateError> {
        let command = StepCommand {
            folder: folder.to_owned(),
            argv: argv.to_vec(),
            env: ONLINE.map(|(k, v)| (k.to_owned(), v.to_owned())).to_vec(),
            timeout,
            read_back: None,
        };
        let source = self.state.join(SOURCE);
        self.run_as(
            StepRequestKind::Fetch,
            StepSource::Base(&source),
            &command,
            cancel,
        )
    }

    /// Takes what the fetch left in the base's tree as the dependencies of the run, before any
    /// code of the patch has run.
    pub fn keep_dependencies(&self) -> Result<(), GateError> {
        let mut turn = self.turn();
        self.save_dependencies(&mut turn).map_err(|e| failed(&e))
    }

    /// Gives both trees the dependencies as they were fetched: a test may have changed its copy.
    /// After a step was cut it touches nothing; the next step then says why it cannot run.
    pub fn restore_dependencies(&self) -> Result<(), GateError> {
        let turn = self.turn();
        if turn.over {
            return Ok(());
        }
        self.put_dependencies(&turn).map_err(|e| failed(&e))
    }

    fn save_dependencies(&self, turn: &mut Turn) -> io::Result<()> {
        let (base, deps) = (self.state.join(BASE), self.state.join(DEPS));
        turn.dependencies = trees::kept_folders(&self.state.join(SOURCE), &base, &self.kept)?;
        trees::remove(&deps)?;
        trees::make_folder(&deps)?;
        for folder in &turn.dependencies {
            if let Some(parent) = folder.parent() {
                std::fs::create_dir_all(deps.join(parent))?;
            }
            trees::mirror_all(&base.join(folder), &deps.join(folder))?;
        }
        Ok(())
    }

    fn put_dependencies(&self, turn: &Turn) -> io::Result<()> {
        for (source, tree) in [(SOURCE, BASE), (CHANGE, WORK)] {
            let (source, tree) = (self.state.join(source), self.state.join(tree));
            // After it, every folder on the way to a kept one is a real one.
            trees::sync(&source, &tree, &self.kept)?;
            let of_a_step = trees::kept_folders(&source, &tree, &self.kept)?
                .into_iter()
                .filter(|folder| !turn.dependencies.contains(folder))
                .filter(|folder| {
                    let name = folder.file_name();
                    turn.dependencies.iter().any(|d| d.file_name() == name)
                        || self
                            .dependency_names
                            .iter()
                            .any(|d| name == Some(d.as_ref()))
                });
            for folder in of_a_step {
                trees::remove(&tree.join(folder))?;
            }
            for folder in &turn.dependencies {
                let to = tree.join(folder);
                // The patch may have removed the folder they were in.
                if to.parent().map(trees::is_folder).transpose()? == Some(true) {
                    trees::mirror_all(&self.state.join(DEPS).join(folder), &to)?;
                }
            }
        }
        Ok(())
    }

    fn turn(&self) -> MutexGuard<'_, Turn> {
        self.turn.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// The turn, or `None` when `cancel` comes first.
    fn wait_for_turn(&self, cancel: &CancelToken) -> Option<MutexGuard<'_, Turn>> {
        loop {
            if cancel.is_cancelled() {
                return None;
            }
            match self.turn.try_lock() {
                Ok(turn) => return Some(turn),
                Err(TryLockError::Poisoned(turn)) => return Some(turn.into_inner()),
                Err(TryLockError::WouldBlock) => thread::sleep(POLL),
            }
        }
    }

    fn run_as(
        &self,
        kind: StepRequestKind,
        source: StepSource<'_>,
        command: &StepCommand,
        cancel: &CancelToken,
    ) -> Result<StepOutput, GateError> {
        let inside = |path: &str| {
            trees::plain(path)
                .map(drop)
                .ok_or_else(|| failed("a path leaves the tree"))
        };
        inside(&command.folder)?;
        command.read_back.as_deref().map(inside).transpose()?;
        let (tree, name, source) = match source {
            StepSource::Patch => (StepRequestTree::Work, WORK, self.change()),
            StepSource::Base(source) => (StepRequestTree::Base, BASE, source.to_path_buf()),
        };
        let request = self.request(kind, tree, command)?;
        let Some(mut turn) = self.wait_for_turn(cancel) else {
            return Ok(cancelled());
        };
        if turn.over {
            return Err(failed(
                "an earlier step was cut, so its tree is not safe to use",
            ));
        }
        let copy = self.state.join(name);
        trees::sync(&source, &copy, &self.kept).map_err(|e| failed(&e))?;
        let Some(result) = self.ask(request, cancel) else {
            turn.over = true;
            return Ok(cancelled());
        };
        let end = match result.ended {
            StepResultEnded::Exited => {
                let code = result.exit_code.ok_or_else(|| failed("no exit code"))?;
                StepEnd::Exited(code.into())
            }
            StepResultEnded::TimedOut => StepEnd::TimedOut,
            StepResultEnded::OutOfMemory => StepEnd::OutOfMemory,
            StepResultEnded::Cancelled => {
                // Its container may still write: nothing is read from the tree.
                turn.over = true;
                return Ok(cancelled());
            }
            StepResultEnded::NeverStarted | StepResultEnded::Refused => {
                return Err(failed(result.ended));
            }
        };
        let file = command
            .read_back
            .as_deref()
            .and_then(|path| trees::read_text(&copy, path, MAX_SOURCE_BYTES as u64));
        Ok(StepOutput {
            end,
            output: result.output.into(),
            truncated: result.output_truncated,
            file,
        })
    }

    /// `None` when no result comes: the step was cut, or the run is over.
    fn ask(&self, request: StepRequest, cancel: &CancelToken) -> Option<StepResult> {
        self.runtime.block_on(async {
            let cut = async {
                while !cancel.is_cancelled() {
                    tokio::time::sleep(POLL).await;
                }
            };
            tokio::select! {
                result = self.steps.run(|step_id| StepRequest { step_id, ..request }) => result,
                () = cut => None,
            }
        })
    }

    /// The request, whose ID the board gives.
    fn request(
        &self,
        kind: StepRequestKind,
        tree: StepRequestTree,
        command: &StepCommand,
    ) -> Result<StepRequest, GateError> {
        let seconds = NonZeroU64::new(command.timeout.as_secs()).unwrap_or(NonZeroU64::MIN);
        // Sorted, and the last value of a name is the one that counts.
        let env: BTreeMap<&String, &String> = command.env.iter().map(|(k, v)| (k, v)).collect();
        let mut caches = self.image.caches.clone();
        caches.sort();
        Ok(StepRequest {
            argv: command
                .argv
                .iter()
                .map(|arg| arg.as_str().try_into())
                .collect::<Result<_, _>>()
                .map_err(failed)?,
            caches,
            env: env
                .into_iter()
                .map(|(name, value)| {
                    Ok(EnvVar {
                        name: name.as_str().try_into().map_err(failed)?,
                        value: value.as_str().try_into().map_err(failed)?,
                    })
                })
                .collect::<Result<_, GateError>>()?,
            folder: command.folder.as_str().try_into().map_err(failed)?,
            image: self.image.digest.clone(),
            kind,
            step_id: StepId(NonZeroU64::MIN),
            timeout_s: seconds,
            tree,
        })
    }
}

impl StepRunner for RunnerSteps {
    fn run(
        &self,
        source: StepSource<'_>,
        command: &StepCommand,
        cancel: &CancelToken,
    ) -> Result<StepOutput, GateError> {
        self.run_as(StepRequestKind::Check, source, command, cancel)
    }
}

fn cancelled() -> StepOutput {
    StepOutput {
        end: StepEnd::Cancelled,
        output: String::new(),
        truncated: false,
        file: None,
    }
}

/// The step did not run. The message never has a path, a command or an output in it.
fn failed(why: impl Display) -> GateError {
    GateError::Spawn {
        program: "a step of the runner".to_owned(),
        message: why.to_string(),
    }
}
