//! Asks the engine for a step over its Unix socket (ADR-C05 D2): in
//! `governed` mode this process runs no command of the repo and no Docker.
//! One line of JSON each way; closing the connection stops the step.

use std::io::{BufRead, BufReader, ErrorKind, Write};
use std::os::unix::net::UnixStream;
use std::path::{Path, PathBuf};
use std::time::Duration;

use aegis_gate::{
    CancelToken, GateError, StepCommand, StepEnd, StepOutput, StepRunner, StepSource,
};

/// How often a wait for the answer looks at the cancel signal.
const POLL: Duration = Duration::from_millis(50);

/// The engine's socket.
#[derive(Debug, Clone)]
pub struct SocketSteps {
    path: PathBuf,
}

impl SocketSteps {
    pub fn new(path: &Path) -> Self {
        Self {
            path: path.to_path_buf(),
        }
    }

    /// The answer's line, or `None` when `cancel` came first.
    fn ask(&self, command: &StepCommand, cancel: &CancelToken) -> std::io::Result<Option<Vec<u8>>> {
        let mut stream = UnixStream::connect(&self.path)?;
        let mut line = serde_json::to_vec(command)?;
        line.push(b'\n');
        stream.write_all(&line)?;
        stream.set_read_timeout(Some(POLL))?;
        let mut answer = Vec::new();
        let mut stream = BufReader::new(stream);
        while !cancel.is_cancelled() {
            // What was read before a timeout stays in `answer`.
            match stream.read_until(b'\n', &mut answer) {
                Ok(_) if answer.ends_with(b"\n") => return Ok(Some(answer)),
                Ok(_) => return Err(ErrorKind::UnexpectedEof.into()),
                Err(e) if matches!(e.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut) => {}
                Err(e) => return Err(e),
            }
        }
        Ok(None)
    }
}

impl StepRunner for SocketSteps {
    fn run(
        &self,
        source: StepSource<'_>,
        command: &StepCommand,
        cancel: &CancelToken,
    ) -> Result<StepOutput, GateError> {
        let failed = |message: String| GateError::Spawn {
            program: "a step of the engine".to_owned(),
            message,
        };
        if source != StepSource::Patch {
            return Err(failed("only the change can be run".to_owned()));
        }
        let answer = self
            .ask(command, cancel)
            .map_err(|e| failed(e.to_string()))?;
        let Some(answer) = answer else {
            return Ok(StepOutput {
                end: StepEnd::Cancelled,
                output: String::new(),
                truncated: false,
                file: None,
            });
        };
        serde_json::from_slice::<Result<StepOutput, String>>(&answer)
            .map_err(|e| failed(e.to_string()))?
            .map_err(failed)
    }
}
