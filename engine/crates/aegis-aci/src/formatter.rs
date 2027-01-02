//! Runs the profile's `edit.format` command on one file, with a time limit
//! and a cap on the output kept. No shell: the argv comes from the profile's
//! command template. The command either rewrites the file in place or, with
//! `[edit] stdin`, reads it on stdin and prints it formatted (#88).

use std::io::{Read, Write};
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::mpsc;
use std::thread;
use std::time::{Duration, Instant};

use aegis_gate::{
    CancelToken, OUTPUT_LOST, SpawnRetry, StepCommand, StepEnd, StepRunner, StepSource,
    out_of_memory, step_env,
};

use aegis_lang::{CommandTemplate, MAX_SOURCE_BYTES, Placeholder, join_dir};

use crate::{AciError, FormatContainer};

/// Where the tree is mounted in the format container, as in the gate's.
const WORKDIR: &str = "/work";

/// `argv` in a fresh container of the profile's image with `root` as
/// `/work`, locked down as the gate's ([`aegis_gate::Hardening`]): no
/// network, no capabilities, bounded, as the host user (so the file keeps
/// its owner); `-i` when the formatter reads stdin. Returns the command and
/// the container's name.
fn in_container(
    c: &FormatContainer,
    root: &Path,
    argv: &[String],
    interactive: bool,
) -> (Vec<String>, String) {
    static NEXT: AtomicU32 = AtomicU32::new(0);
    let name = format!(
        "aegis-format-{}-{}",
        std::process::id(),
        NEXT.fetch_add(1, Ordering::Relaxed)
    );
    let mut out: Vec<String> = [c.docker.as_str(), "run", "--rm", "--name", &name]
        .map(str::to_owned)
        .to_vec();
    if interactive {
        out.insert(2, "-i".to_owned());
    }
    out.extend(c.hardening().args("none"));
    out.extend([
        "--volume".to_owned(),
        format!("{}:{WORKDIR}", root.display()),
        "--workdir".to_owned(),
        WORKDIR.to_owned(),
    ]);
    for (host, inside) in &c.mounts {
        out.extend(["--volume".to_owned(), format!("{host}:{inside}:ro")]);
    }
    out.push(c.image.clone());
    out.extend(argv.iter().cloned());
    (out, name)
}

/// A formatter still running after this long is killed.
pub(crate) const TIMEOUT: Duration = Duration::from_secs(60);

/// Bytes of stdout/stderr kept for the agent.
const MAX_OUTPUT_BYTES: u64 = 16 * 1024;

/// Lines of formatter output shown to the agent.
const MAX_MESSAGE_LINES: usize = 20;

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Failure {
    Exit {
        code: Option<i32>,
        message: String,
    },
    TimedOut,
    /// The server is shutting down.
    Cancelled,
}

/// How long to wait for the output pipes to close once the formatter has
/// exited. A daemon it started may hold them open for good; its output is
/// then dropped rather than blocking the edit.
const PIPE_GRACE: Duration = Duration::from_secs(2);

/// The formatted file a stdin formatter may print: a source file's limit,
/// and one more byte to tell a longer output.
const MAX_FORMATTED_BYTES: u64 = MAX_SOURCE_BYTES as u64 + 1;

/// Reads up to `limit` bytes of `stream` on its own thread. The thread
/// keeps draining the rest so the formatter never blocks on a full pipe,
/// and is left behind if the pipe never closes.
fn capture(stream: Option<impl Read + Send + 'static>, limit: u64) -> mpsc::Receiver<Vec<u8>> {
    let (sender, receiver) = mpsc::channel();
    thread::spawn(move || {
        let mut buf = Vec::new();
        if let Some(s) = stream {
            let mut limited = s.take(limit);
            let _ = limited.read_to_end(&mut buf);
            let _ = sender.send(buf);
            let _ = std::io::copy(&mut limited.into_inner(), &mut std::io::sink());
        } else {
            let _ = sender.send(buf);
        }
    });
    receiver
}

/// How the formatter ended: by itself, or killed for the [`Failure`].
fn wait(
    child: &mut Child,
    program: &str,
    cancel: &CancelToken,
) -> Result<Result<std::process::ExitStatus, Failure>, AciError> {
    let started = Instant::now();
    loop {
        let status = child.try_wait().map_err(|e| AciError::Formatter {
            program: program.to_owned(),
            message: e.to_string(),
        })?;
        if let Some(status) = status {
            return Ok(Ok(status));
        }
        let failure = if cancel.is_cancelled() {
            Failure::Cancelled
        } else if started.elapsed() >= TIMEOUT {
            Failure::TimedOut
        } else {
            thread::sleep(Duration::from_millis(20));
            continue;
        };
        let _ = child.kill();
        let _ = child.wait();
        return Ok(Err(failure));
    }
}

/// A `docker` client in a process group of its own. The client of the MCP
/// session signals this server's whole group when it closes: it must not
/// end the one that removes a container, nor a run whose container would
/// then go on without it. Other formatters stay in the group, and go with it.
fn docker_client(docker: &str) -> Command {
    let mut command = Command::new(docker);
    #[cfg(unix)]
    std::os::unix::process::CommandExt::process_group(&mut command, 0);
    command
}

/// Removes the container, also one created but not started yet.
fn remove(docker: &str, name: &str) {
    let removed = docker_client(docker)
        .args(["rm", "--force", "--volumes", name])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status_retrying();
    if !removed.as_ref().is_ok_and(|status| status.success()) {
        eprintln!("aegis-aci: removing the container {name} failed: {removed:?}");
    }
}

fn failed(message: impl Into<String>) -> Result<Result<Option<String>, Failure>, AciError> {
    Ok(Err(Failure::Exit {
        code: None,
        message: message.into(),
    }))
}

/// Feeds the file to a formatter that reads stdin, and puts what it printed
/// in the file's place once it ended well: a step has no stdin. The file and
/// the command are arguments, never part of the script.
const STDIN_SCRIPT: &str = r#"f=$1; shift; t=$(mktemp) && "$@" < "$f" > "$t" && cat "$t" > "$f""#;

/// The file a step formats: `relative` to `folder`, the part of the repo it
/// is in, with `text` in it now.
pub(crate) struct StepFile<'a> {
    pub folder: &'a str,
    pub relative: &'a str,
    pub text: &'a str,
    /// The formatter reads it on stdin and prints it (`[edit] stdin`).
    pub on_stdin: bool,
}

/// [`run`] as a step of the engine, on its copy of the tree; always the
/// formatted text, which the caller writes.
pub(crate) fn run_as_step(
    steps: &dyn StepRunner,
    command: &CommandTemplate,
    file: StepFile<'_>,
    cancel: &CancelToken,
) -> Result<Result<Option<String>, Failure>, AciError> {
    let argument = format!("./{}", file.relative);
    let argv = command.render(&[(Placeholder::File, &argument)])?;
    let program = argv[0].clone();
    let argv = match file.on_stdin {
        true => ["sh", "-c", STDIN_SCRIPT, "sh", &argument]
            .map(str::to_owned)
            .into_iter()
            .chain(argv)
            .collect(),
        false => argv,
    };
    let command = StepCommand {
        folder: file.folder.to_owned(),
        argv,
        env: step_env(&[]),
        timeout: TIMEOUT,
        read_back: Some(join_dir(file.folder, file.relative)),
    };
    let ran = steps
        .run(StepSource::Patch, &command, cancel)
        .map_err(|e| AciError::Formatter {
            program,
            message: e.to_string(),
        })?;
    match ran.end {
        StepEnd::Cancelled => Ok(Err(Failure::Cancelled)),
        StepEnd::TimedOut => Ok(Err(Failure::TimedOut)),
        StepEnd::OutOfMemory => failed(out_of_memory(None)),
        StepEnd::Exited(_) if ran.truncated => failed(OUTPUT_LOST),
        StepEnd::Exited(0) => match ran.file {
            None => failed("the formatter left no text file of a source file's size"),
            // As in `run`: it printed nothing, which is no formatted file.
            Some(text) if text.is_empty() && !file.text.is_empty() => {
                failed("the formatter printed nothing")
            }
            Some(text) => Ok(Ok(Some(text))),
        },
        StepEnd::Exited(code) => Ok(Err(Failure::Exit {
            code: Some(code),
            message: first_lines(&ran.output),
        })),
    }
}

/// What the agent sees of a formatter's output.
fn first_lines(output: &str) -> String {
    output
        .lines()
        .filter(|l| !l.trim().is_empty())
        .take(MAX_MESSAGE_LINES)
        .collect::<Vec<_>>()
        .join("\n")
}

/// `relative` is the file's path from `root`; it is passed as `./path` so
/// a name starting with `-` cannot read as an option. With `input` the
/// formatter reads it on stdin, and its stdout is the formatted file
/// (`Ok(Some(text))`); without, it rewrites the file (`Ok(None)`).
pub(crate) fn run(
    command: &CommandTemplate,
    root: &Path,
    relative: &str,
    container: Option<&FormatContainer>,
    input: Option<&str>,
    cancel: &CancelToken,
) -> Result<Result<Option<String>, Failure>, AciError> {
    if cancel.is_cancelled() {
        return Ok(Err(Failure::Cancelled));
    }
    let argument = format!("./{relative}");
    let argv = command.render(&[(Placeholder::File, &argument)])?;
    let (argv, name) = match container {
        Some(c) => {
            let (argv, name) = in_container(c, root, &argv, input.is_some());
            (argv, Some((c.docker.clone(), name)))
        }
        None => (argv, None),
    };
    let program = argv[0].clone();
    let mut client = if name.is_some() {
        docker_client(&program)
    } else {
        Command::new(&program)
    };
    let mut child = client
        .args(&argv[1..])
        .current_dir(root)
        .stdin(if input.is_some() {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn_retrying()
        .map_err(|e| AciError::Formatter {
            program: program.clone(),
            message: e.to_string(),
        })?;
    // On its own thread: a formatter that writes before it has read all of
    // stdin would otherwise block on a full pipe, and us with it.
    if let (Some(text), Some(mut pipe)) = (input, child.stdin.take()) {
        let text = text.to_owned();
        thread::spawn(move || {
            let _ = pipe.write_all(text.as_bytes());
        });
    }
    let out_limit = if input.is_some() {
        MAX_FORMATTED_BYTES
    } else {
        MAX_OUTPUT_BYTES
    };
    let stdout = capture(child.stdout.take(), out_limit);
    let stderr = capture(child.stderr.take(), MAX_OUTPUT_BYTES);
    let status = match wait(&mut child, &program, cancel)? {
        Ok(status) => status,
        Err(failure) => {
            // Killing the client leaves the container running.
            if let Some((docker, name)) = &name {
                remove(docker, name);
            }
            return Ok(Err(failure));
        }
    };
    if status.success() {
        let Some(text) = input else {
            return Ok(Ok(None));
        };
        let Ok(out) = stdout.recv_timeout(PIPE_GRACE) else {
            return failed("the formatter's output did not end");
        };
        if out.len() as u64 >= MAX_FORMATTED_BYTES {
            return failed("the formatter printed more than a source file may hold");
        }
        // An empty file for a non-empty one is a formatter that printed
        // nothing (a wrong flag), not a formatted file.
        if out.is_empty() && !text.is_empty() {
            return failed("the formatter printed nothing");
        }
        return match String::from_utf8(out) {
            Ok(formatted) => Ok(Ok(Some(formatted))),
            Err(_) => failed("the formatter printed text that is not UTF-8"),
        };
    }
    let deadline = Instant::now() + PIPE_GRACE;
    let output = [stderr, stdout]
        .into_iter()
        .map(|r| {
            let left = deadline.saturating_duration_since(Instant::now());
            String::from_utf8_lossy(&r.recv_timeout(left).unwrap_or_default()).into_owned()
        })
        .collect::<Vec<_>>()
        .join("\n");
    Ok(Err(Failure::Exit {
        code: status.code(),
        message: first_lines(&output),
    }))
}
