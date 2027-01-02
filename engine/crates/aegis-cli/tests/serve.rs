//! `aegis-local serve` as the container starts it.

use std::process::Command;

/// Before it listens, so this needs no free port. The value is not in the message.
#[test]
fn it_ends_at_once_without_a_session_key() {
    for key in [
        None,
        Some("too-short"),
        Some("has a space, and is long enough otherwise"),
    ] {
        let mut engine = Command::new(env!("CARGO_BIN_EXE_aegis-local"));
        engine.args(["serve", "--mode", "governed"]).env_clear();
        if let Some(key) = key {
            engine.env("SESSION_API_KEY", key);
        }
        let ended = engine.output().expect("ran");
        let error = String::from_utf8(ended.stderr).expect("UTF-8");
        assert_eq!(ended.status.code(), Some(2), "{error}");
        assert!(error.contains("SESSION_API_KEY"), "{error}");
        assert!(key.is_none_or(|key| !error.contains(key)), "{error}");
    }
}
