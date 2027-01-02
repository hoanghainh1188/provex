//! The formatter and `run_tests` as steps of the engine (#157, ADR-C05 D2): what is asked for, and
//! what of the answer reaches the file and the agent.

use crate::common;

use std::sync::{Arc, Mutex};
use std::time::Duration;

use aegis_aci::{Aci, EditOutcome, Rejection};
use aegis_gate::{
    CancelToken, Exit, GateError, StepCommand, StepEnd, StepOutput, StepRunner, StepSource,
};
use aegis_lang::{Language, ProfileOverrides};
use common::{Scratch, profile};

const CODE: &str = "pub fn x() {}\n";

#[derive(Debug)]
struct Fake {
    answer: Option<StepOutput>,
    asked: Mutex<Vec<StepCommand>>,
}

impl StepRunner for Fake {
    fn run(
        &self,
        source: StepSource<'_>,
        command: &StepCommand,
        _: &CancelToken,
    ) -> Result<StepOutput, GateError> {
        assert_eq!(source, StepSource::Patch);
        self.asked.lock().unwrap().push(command.clone());
        self.answer.clone().ok_or_else(|| GateError::Spawn {
            program: "a step".into(),
            message: "refused".into(),
        })
    }
}

fn output(end: StepEnd, output: &str, file: Option<&str>) -> StepOutput {
    StepOutput {
        end,
        output: output.into(),
        truncated: false,
        file: file.map(str::to_owned),
    }
}

/// The Rust fixture's tools, with programs that are on no machine.
fn aci(repo: &Scratch, on_stdin: bool, answer: Option<StepOutput>) -> (Aci, Arc<Fake>) {
    let overrides: ProfileOverrides = toml::from_str(&format!(
        "edit_format = [\"no-such-format\", \"{{file}}\"]\nedit_stdin = {on_stdin}\n\
         [gate]\nrepro_test = [\"no-such-test\", \"{{test}}\"]\n"
    ))
    .unwrap();
    let fake = Arc::new(Fake {
        answer,
        asked: Mutex::default(),
    });
    let aci = repo
        .aci(profile(Language::Rust, &overrides))
        .with_steps(fake.clone());
    (aci, fake)
}

#[test]
fn the_formatted_text_is_what_gets_written() {
    for on_stdin in [false, true] {
        let repo = Scratch::fixture("rust");
        let answer = output(StepEnd::Exited(0), "", Some("pub fn formatted() {}\n"));
        let (mut aci, fake) = aci(&repo, on_stdin, Some(answer));
        let outcome = aci.create_file("src/a b;c.rs", CODE).unwrap();
        assert!(matches!(outcome, EditOutcome::Applied(_)), "{outcome:?}");
        assert_eq!(repo.read("src/a b;c.rs"), "pub fn formatted() {}\n");

        let asked = fake.asked.lock().unwrap();
        let [command] = &asked[..] else {
            panic!("{asked:?}");
        };
        assert_eq!(command.folder, "");
        assert_eq!(command.read_back.as_deref(), Some("src/a b;c.rs"));
        assert_eq!(command.timeout, Duration::from_secs(60));
        let format = ["no-such-format", "./src/a b;c.rs"];
        if on_stdin {
            // The name is an argument: nothing of it is in the script.
            assert_eq!(command.argv[..2], ["sh", "-c"]);
            assert!(!command.argv[2].contains("a b"), "{}", command.argv[2]);
            assert_eq!(command.argv[3..5], ["sh", "./src/a b;c.rs"]);
            assert_eq!(command.argv[5..], format);
        } else {
            assert_eq!(command.argv, format);
        }
    }
}

/// The script itself, as a container would run it.
#[test]
fn the_script_feeds_the_file_to_the_formatter() {
    let repo = Scratch::fixture("rust");
    let (mut aci, fake) = aci(
        &repo,
        true,
        Some(output(StepEnd::Exited(0), "", Some(CODE))),
    );
    aci.create_file("src/new.rs", CODE).unwrap();
    let argv = fake.asked.lock().unwrap()[0].argv.clone();
    let run = |format: &[&str]| {
        repo.write("src/new.rs", "b\na\n");
        std::process::Command::new(&argv[0])
            .args(&argv[1..5])
            .args(format)
            .current_dir(repo.repo())
            .status()
            .unwrap()
            .code()
    };
    assert_eq!(run(&["sort"]), Some(0));
    assert_eq!(repo.read("src/new.rs"), "a\nb\n");
    // One that fails halfway leaves the file as it was, and its exit code.
    assert_eq!(run(&["sh", "-c", "echo half; exit 7"]), Some(7));
    assert_eq!(repo.read("src/new.rs"), "b\na\n");
}

#[test]
fn a_formatter_step_that_did_not_end_well_changes_nothing() {
    let cut = StepOutput {
        truncated: true,
        ..output(StepEnd::Exited(0), "", Some("fn bad() {}\n"))
    };
    for (answer, says) in [
        (
            output(StepEnd::Exited(1), "\nbad syntax\n", Some(CODE)),
            "bad syntax",
        ),
        (output(StepEnd::Exited(0), "", None), "left no text file"),
        (output(StepEnd::Exited(0), "", Some("")), "printed nothing"),
        (
            output(StepEnd::TimedOut, "", Some("fn bad() {}\n")),
            "timed out",
        ),
        (
            output(StepEnd::OutOfMemory, "", Some("fn bad() {}\n")),
            "out of memory",
        ),
        (
            output(StepEnd::Cancelled, "", Some("fn bad() {}\n")),
            "stopped",
        ),
        (cut, "cannot be trusted"),
    ] {
        let repo = Scratch::fixture("rust");
        let (mut aci, _) = aci(&repo, true, Some(answer));
        let outcome = aci.create_file("src/new.rs", CODE).unwrap();
        let EditOutcome::Rejected {
            reason: Rejection::Formatter { message, .. },
            ..
        } = outcome
        else {
            panic!("{says}: {outcome:?}");
        };
        assert!(message.contains(says), "{says}: {message}");
        assert!(!repo.repo().join("src/new.rs").exists(), "{says}");
    }
    let repo = Scratch::fixture("rust");
    let (mut aci, _) = aci(&repo, true, None);
    assert!(aci.create_file("src/new.rs", CODE).is_err());
    assert!(!repo.repo().join("src/new.rs").exists());
}

#[test]
fn a_test_passes_only_when_its_step_ended_well() {
    let ok = "test a ... ok\ntest result: ok. 1 passed; 0 failed\n";
    let cut = StepOutput {
        truncated: true,
        ..output(StepEnd::Exited(0), ok, None)
    };
    for (answer, exit, says) in [
        (
            output(StepEnd::Exited(0), ok, None),
            Exit::Code(0),
            "PASSED",
        ),
        (
            output(StepEnd::Exited(101), "no\n", None),
            Exit::Code(101),
            "FAILED",
        ),
        (cut, Exit::Truncated, "FAILED"),
        (
            output(StepEnd::TimedOut, ok, None),
            Exit::TimedOut,
            "TIMED OUT",
        ),
        (
            output(StepEnd::OutOfMemory, ok, None),
            Exit::OutOfMemory { limit_mb: None },
            "FAILED",
        ),
        (
            output(StepEnd::Cancelled, "", None),
            Exit::Cancelled,
            "CANCELLED",
        ),
    ] {
        let repo = Scratch::fixture("rust");
        let (mut aci, fake) = aci(&repo, true, Some(answer));
        let ran = aci.run_tests("a").unwrap();
        assert_eq!(ran.exit, exit);
        assert!(ran.to_string().starts_with(says), "{ran}");
        let asked = fake.asked.lock().unwrap();
        assert_eq!(asked[0].argv, ["no-such-test", "a"]);
        assert_eq!(asked[0].read_back, None);
    }
    let repo = Scratch::fixture("rust");
    let (mut aci, _) = aci(&repo, true, None);
    assert!(aci.run_tests("a").is_err());
}

/// It would read and build the repo in the engine's own container.
#[test]
fn there_is_no_language_server() {
    let repo = Scratch::fixture("rust");
    let here = repo.aci(profile(Language::Rust, &ProfileOverrides::default()));
    assert!(here.has_language_server());
    let (mut aci, _) = aci(&repo, true, None);
    assert!(!aci.has_language_server());
    assert!(aci.start_language_server().is_ok());
}
