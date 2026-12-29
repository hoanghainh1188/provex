//! What the log gets when a part of a repo's settings does not read (#878).
//!
//! Keep this the only test of its binary. `tracing` caches for the whole
//! process whether a log statement is wanted. Another test that reaches the
//! same statement on a thread without a subscriber can turn it off while
//! this one captures the log.

use std::io::Write;
use std::sync::{Arc, Mutex};

use aegis_app::repo_settings::{or_warn, part};
use aegis_store::{ModeName, Repo, RepoId, TenantId};
use serde_json::json;

#[derive(Clone, Default)]
struct Logged(Arc<Mutex<Vec<u8>>>);

impl Write for Logged {
    fn write(&mut self, b: &[u8]) -> std::io::Result<usize> {
        self.0.lock().unwrap().extend_from_slice(b);
        Ok(b.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

/// What the log got while `f` ran, on this thread.
fn logged(f: impl FnOnce()) -> String {
    let buf = Logged::default();
    let out = buf.clone();
    let subscriber = tracing_subscriber::fmt()
        .with_writer(move || out.clone())
        .with_ansi(false)
        .finish();
    tracing::subscriber::with_default(subscriber, f);
    let text = buf.0.lock().unwrap().clone();
    String::from_utf8(text).unwrap()
}

#[test]
fn a_broken_part_is_logged_with_its_repo_not_silently_defaulted() {
    let r = Repo {
        id: RepoId(1),
        slug: "logged-repo".into(),
        url: String::new(),
        default_branch: "main".into(),
        language: "rust".into(),
        mode: ModeName::POC,
        max_concurrent_jobs: 1,
        config: json!({ "x": "not a number" }),
        created_at: time::OffsetDateTime::UNIX_EPOCH,
        tenant_id: TenantId::DEFAULT,
    };
    let log = logged(|| {
        assert_eq!(or_warn(part::<u32>(&r, &["x"]), None, "using none"), None);
        assert_eq!(or_warn(part::<u32>(&r, &["x"]), None, "using none"), None);
    });
    assert_eq!(log.matches("WARN").count(), 1, "{log}");
    assert!(
        log.contains("logged-repo") && log.contains("part=x") && log.contains("using none"),
        "{log}"
    );
}
