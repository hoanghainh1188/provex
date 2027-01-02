//! The files a Run Contract lets a job change (ADR-C05 D5), compared as the
//! platform's `checkScope` does. What is not surely the same there matches
//! only word for word: the platform checks the patch again, so this side may
//! be stricter and never looser.

use serde::{Deserialize, Serialize};

/// A pattern that means more paths than this is no pattern.
const MAX_ALTERNATIVES: usize = 1024;

/// The plan of a governed job.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PlannedChanges {
    /// The folder of the run, relative to the root of the repo; empty is the
    /// whole repo.
    pub folder: String,
    /// Paths and patterns, all from the root of the repo.
    pub files: Vec<String>,
}

impl PlannedChanges {
    /// Whether the job may change `path`, given from the root of the repo.
    pub fn allows(&self, path: &str) -> bool {
        is_safe(path) && self.in_folder(path) && self.files.iter().any(|p| matches(path, p))
    }

    fn in_folder(&self, path: &str) -> bool {
        self.folder.is_empty()
            || path
                .strip_prefix(&self.folder)
                .is_some_and(|rest| rest.starts_with('/'))
    }
}

/// A relative path without an empty, `.` or `..` segment. Nothing else is in
/// a plan.
fn is_safe(path: &str) -> bool {
    !path.contains(['\\', '\0'])
        && path
            .split('/')
            .all(|segment| !matches!(segment, "" | "." | ".."))
}

fn matches(path: &str, pattern: &str) -> bool {
    if !is_safe(pattern) {
        return false;
    }
    if path == pattern {
        return true;
    }
    let path: Vec<&str> = path.split('/').collect();
    alternatives(pattern).is_some_and(|all| {
        all.iter().any(|one| {
            let pattern: Vec<&str> = one.split('/').collect();
            segments_match(&path, &pattern)
        })
    })
}

/// `pattern` without its braces, one for each choice; `None` for syntax this
/// side does not read.
fn alternatives(pattern: &str) -> Option<Vec<String>> {
    let extended = ["@(", "!(", "+(", "*(", "?("];
    if pattern.contains('[')
        || pattern.contains("${")
        || extended.iter().any(|x| pattern.contains(x))
    {
        return None;
    }
    let mut done = Vec::new();
    let mut open = vec![pattern.to_owned()];
    while let Some(next) = open.pop() {
        if done.len() + open.len() >= MAX_ALTERNATIVES {
            return None;
        }
        let Some(start) = next.find('{') else {
            if next.contains('}') {
                return None;
            }
            done.push(next);
            continue;
        };
        let (choices, end) = choices(&next[start + 1..])?;
        let (head, tail) = (&next[..start], &next[start + 1 + end..]);
        open.extend(choices.iter().map(|c| format!("{head}{c}{tail}")));
    }
    Some(done)
}

/// The choices of a brace whose inside starts `text`, and where `text` goes
/// on after it. `None` without a comma (`{x}`, `{1..3}`) or an end.
fn choices(text: &str) -> Option<(Vec<&str>, usize)> {
    let (mut found, mut from, mut depth) = (Vec::new(), 0, 0_u32);
    for (at, c) in text.char_indices() {
        match c {
            '{' => depth += 1,
            '}' if depth == 0 => {
                found.push(&text[from..at]);
                return (found.len() > 1).then_some((found, at + 1));
            }
            '}' => depth -= 1,
            ',' if depth == 0 => {
                found.push(&text[from..at]);
                from = at + 1;
            }
            _ => {}
        }
    }
    None
}

/// `**` stands for any folders but hidden ones; as the last segment it needs
/// at least one name.
fn segments_match(path: &[&str], pattern: &[&str]) -> bool {
    // `reach[i]`: the pattern so far matches the first `i` segments.
    let mut reach = vec![false; path.len() + 1];
    reach[0] = true;
    for (n, segment) in pattern.iter().enumerate() {
        let mut next = vec![false; path.len() + 1];
        if *segment == "**" {
            let last = n + 1 == pattern.len();
            for i in 0..=path.len() {
                let stays = reach[i] && !last;
                let goes_on =
                    i > 0 && !path[i - 1].starts_with('.') && (reach[i - 1] || next[i - 1]);
                next[i] = stays || goes_on;
            }
        } else {
            for i in 1..=path.len() {
                next[i] = reach[i - 1] && segment_matches(path[i - 1], segment);
            }
        }
        reach = next;
    }
    reach[path.len()]
}

/// One name against `*` and `?`, neither of which stands for a first dot.
/// JavaScript counts UTF-16 units, so `?` does too.
fn segment_matches(name: &str, pattern: &str) -> bool {
    if pattern.is_empty() || (name.starts_with('.') && !pattern.starts_with('.')) {
        return false;
    }
    let (star, any) = (u16::from(b'*'), u16::from(b'?'));
    let name: Vec<u16> = name.encode_utf16().collect();
    let mut reach = vec![false; name.len() + 1];
    reach[0] = true;
    for p in pattern.encode_utf16() {
        let mut next = vec![false; name.len() + 1];
        for i in 0..=name.len() {
            next[i] = if p == star {
                reach[i] || (i > 0 && next[i - 1])
            } else {
                i > 0 && reach[i - 1] && (p == any || p == name[i - 1])
            };
        }
        reach = next;
    }
    reach[name.len()]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(Deserialize)]
    struct Case {
        pattern: String,
        file: String,
        platform: bool,
        engine: bool,
    }

    /// The platform's tests read the same file.
    #[test]
    fn the_shared_cases_match_as_written_and_never_looser() {
        let file = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../../contracts/fixtures/planned-files/cases.json"
        );
        let cases: Vec<Case> = serde_json::from_slice(&std::fs::read(file).unwrap()).unwrap();
        assert!(cases.len() > 40);
        for c in cases {
            let (pattern, file) = (&c.pattern, &c.file);
            let plan = PlannedChanges {
                folder: String::new(),
                files: vec![pattern.clone()],
            };
            assert_eq!(plan.allows(file), c.engine, "{pattern:?} on {file:?}");
            assert!(!c.engine || c.platform, "looser: {pattern:?} on {file:?}");
        }
    }

    #[test]
    fn a_planned_file_outside_the_folder_of_the_run_is_not_allowed() {
        let plan = PlannedChanges {
            folder: "crates/a".into(),
            files: vec!["**".into()],
        };
        assert!(plan.allows("crates/a/src/lib.rs"));
        for outside in ["crates/ab/lib.rs", "crates/a", "crates/b/lib.rs", "x.rs"] {
            assert!(!plan.allows(outside), "{outside}");
        }
    }

    #[test]
    fn a_pattern_cannot_take_all_the_time_or_memory() {
        let braces = "{a,b}".repeat(200);
        let stars = "*a".repeat(500);
        let plan = PlannedChanges {
            folder: String::new(),
            files: vec![braces, stars, "**/".repeat(300) + "x"],
        };
        assert!(!plan.allows(&"a".repeat(1000).replace("aaaaaaaaaa", "aaaaaaaaa/")));
    }
}
