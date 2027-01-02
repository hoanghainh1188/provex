//! Where the ACI asks for its steps (ADR-C05 D2): a Unix socket in a folder no step sees. One
//! request a connection, one line of JSON each way. The ACI names a command and a folder; the
//! rest is for the engine to choose, and the step is always one on the change.

use std::fs::{self, Permissions};
use std::io;
use std::os::unix::fs::PermissionsExt;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use aegis_gate::{CancelToken, StepCommand, StepOutput, StepRunner, StepSource};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::{UnixListener, UnixStream};
use tokio::task::{JoinHandle, JoinSet};

/// A request holds a command line, never a file.
const MAX_REQUEST_BYTES: u64 = 2 * 1024 * 1024;

/// How long to wait after a connection could not be accepted.
const RETRY: Duration = Duration::from_millis(100);

/// The open socket; it goes with the value, and so do the steps asked for through it.
#[derive(Debug)]
pub struct StepSocket {
    path: PathBuf,
    accepting: JoinHandle<()>,
}

impl StepSocket {
    /// Needs a tokio runtime.
    pub fn open(path: PathBuf, steps: Arc<dyn StepRunner>) -> io::Result<Self> {
        crate::trees::remove(&path)?;
        let listener = UnixListener::bind(&path)?;
        fs::set_permissions(&path, Permissions::from_mode(0o600))?;
        let accepting = tokio::spawn(async move {
            let mut asked = JoinSet::new();
            loop {
                match listener.accept().await {
                    Ok((stream, _)) => {
                        asked.spawn(answer(stream, Arc::clone(&steps)));
                    }
                    // Out of file descriptors, say. To give up would cut the step that runs.
                    Err(e) => {
                        tracing::warn!(error = %e, "a step's connection was not accepted");
                        tokio::time::sleep(RETRY).await;
                    }
                }
                while asked.try_join_next().is_some() {}
            }
        });
        Ok(Self { path, accepting })
    }
}

impl Drop for StepSocket {
    fn drop(&mut self) {
        self.accepting.abort();
        // It is in the state volume, which goes with the run.
        let _ = fs::remove_file(&self.path);
    }
}

/// Cuts the step when nobody waits for it any more.
struct CutOnDrop(CancelToken);

impl Drop for CutOnDrop {
    fn drop(&mut self) {
        self.0.cancel();
    }
}

async fn answer(mut stream: UnixStream, steps: Arc<dyn StepRunner>) {
    let (read, mut write) = stream.split();
    let mut read = BufReader::new(read);
    let mut line = Vec::new();
    let asked = (&mut read)
        .take(MAX_REQUEST_BYTES)
        .read_until(b'\n', &mut line)
        .await;
    if asked.is_err() {
        return;
    }
    let cut = CutOnDrop(CancelToken::new());
    let reply = match serde_json::from_slice::<StepCommand>(&line) {
        Ok(command) => {
            let cancel = cut.0.clone();
            let run = tokio::task::spawn_blocking(move || {
                steps.run(StepSource::Patch, &command, &cancel)
            });
            let mut more = [0u8; 1];
            tokio::select! {
                ran = run => match ran {
                    Ok(Ok(output)) => Ok(output),
                    Ok(Err(e)) => Err(e.to_string()),
                    Err(_) => Err("the step did not finish".to_owned()),
                },
                // The client says nothing more: it has closed.
                _ = read.read(&mut more) => return,
            }
        }
        Err(_) => Err("not a step".to_owned()),
    };
    let reply: Result<StepOutput, String> = reply;
    let Ok(mut text) = serde_json::to_vec(&reply) else {
        return;
    };
    text.push(b'\n');
    // It fails only when the client has gone.
    let _ = write.write_all(&text).await;
}
