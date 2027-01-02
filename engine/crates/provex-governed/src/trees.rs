//! Copies of a tree for untrusted code to work on (ADR-C05 D2). The copy is made to match its
//! source again before each use. Nothing the code left in it is followed or trusted: no symlink,
//! no type of file, no permission.
//!
//! Only for a copy nobody writes to at the time: between a check and its use here, a symlink
//! could take the place of a folder.

use std::collections::BTreeSet;
use std::ffi::{OsStr, OsString};
use std::fs::{self, File, Metadata, Permissions};
use std::io::{self, ErrorKind, Read};
use std::os::unix::fs::{MetadataExt, PermissionsExt, symlink};
use std::path::{Component, Path, PathBuf};

/// Each copy has an empty one of its own, a place for the runner's read-only mount.
const DOT_GIT: &str = ".git";
/// What the engine needs to read a folder, and to remove what is in it.
const OWNER_ALL: u32 = 0o700;

/// Makes `copy` match `source`, without the `.git` at the root of either. What the source does
/// not have goes, except folders named in `kept`, which hold builds and dependencies.
///
/// A file that is the same stays untouched: its time tells build tools that nothing changed.
pub fn sync(source: &Path, copy: &Path, kept: &[String]) -> io::Result<()> {
    mirror(source, copy, kept, true)
}

/// Makes `copy` the same as `source`, with nothing kept.
pub fn mirror_all(source: &Path, copy: &Path) -> io::Result<()> {
    make_folder(copy)?;
    mirror(source, copy, &[], false)
}

fn mirror(source: &Path, copy: &Path, kept: &[String], root: bool) -> io::Result<()> {
    let skipped = |name: &OsStr| root && name == DOT_GIT;
    own(copy)?;
    let wanted: BTreeSet<OsString> = names(source)?;
    for name in names(copy)? {
        let path = copy.join(&name);
        let keeps = kept.iter().any(|k| name == k.as_str()) && is_folder(&path)?;
        if !skipped(&name) && !wanted.contains(&name) && !keeps {
            remove(&path)?;
        }
    }
    for name in wanted.iter().filter(|name| !skipped(name)) {
        let (from, to) = (source.join(name), copy.join(name));
        let meta = fs::symlink_metadata(&from)?;
        if meta.is_dir() {
            make_folder(&to)?;
            mirror(&from, &to, kept, false)?;
        } else if meta.is_symlink() {
            let target = fs::read_link(&from)?;
            if fs::read_link(&to).ok().as_ref() != Some(&target) {
                remove(&to)?;
                symlink(&target, &to)?;
            }
        } else if meta.is_file() {
            if !same_file(&from, &meta, &to)? {
                remove(&to)?;
                fs::copy(&from, &to)?;
            }
        } else {
            return Err(io::Error::new(
                ErrorKind::InvalidInput,
                "neither a file, a folder nor a symlink",
            ));
        }
    }
    Ok(())
}

/// The folders of `copy` named in `kept` that `source` does not have, from the root of the copy.
pub fn kept_folders(source: &Path, copy: &Path, kept: &[String]) -> io::Result<Vec<PathBuf>> {
    let mut found = Vec::new();
    let mut open = vec![PathBuf::new()];
    while let Some(folder) = open.pop() {
        for name in names(&copy.join(&folder))? {
            let path = folder.join(&name);
            if !is_folder(&copy.join(&path))? || path == Path::new(DOT_GIT) {
                continue;
            }
            if is_folder(&source.join(&path))? {
                open.push(path);
            } else if kept.iter().any(|k| name == k.as_str()) {
                found.push(path);
            }
        }
    }
    found.sort();
    Ok(found)
}

/// Creates the folder, in place of anything else of that name.
pub fn make_folder(path: &Path) -> io::Result<()> {
    if is_folder(path)? {
        return Ok(());
    }
    remove(path)?;
    fs::create_dir(path)
}

/// Removes what is at `path`, if anything. A symlink goes, not what it names.
pub fn remove(path: &Path) -> io::Result<()> {
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.is_dir() => {
            own(path)?;
            for name in names(path)? {
                remove(&path.join(name))?;
            }
            fs::remove_dir(path)
        }
        Ok(_) => fs::remove_file(path),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e),
    }
}

/// The text of the file `path` of `tree`: a regular file, with no symlink on the way, of at most
/// `max` bytes of UTF-8. `None` for anything else, and for a file that is not there.
pub fn read_text(tree: &Path, path: &str, max: u64) -> Option<String> {
    let mut at = tree.to_path_buf();
    let mut parts = plain(path)?.into_iter().peekable();
    while let Some(part) = parts.next() {
        at.push(part);
        let meta = fs::symlink_metadata(&at).ok()?;
        let right = match parts.peek() {
            Some(_) => meta.is_dir(),
            None => meta.is_file(),
        };
        if !right {
            return None;
        }
    }
    let mut text = Vec::new();
    File::open(&at)
        .ok()?
        .take(max + 1)
        .read_to_end(&mut text)
        .ok()?;
    (text.len() as u64 <= max)
        .then(|| String::from_utf8(text).ok())
        .flatten()
}

/// The names of a path inside a tree; `None` when it could lead out of it.
pub fn plain(path: &str) -> Option<Vec<&OsStr>> {
    Path::new(path)
        .components()
        .filter(|part| *part != Component::CurDir)
        .map(|part| match part {
            Component::Normal(name) => Some(name),
            _ => None,
        })
        .collect()
}

fn names(folder: &Path) -> io::Result<BTreeSet<OsString>> {
    fs::read_dir(folder)?
        .map(|entry| entry.map(|e| e.file_name()))
        .collect()
}

pub fn is_folder(path: &Path) -> io::Result<bool> {
    match fs::symlink_metadata(path) {
        Ok(meta) => Ok(meta.is_dir()),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(false),
        Err(e) => Err(e),
    }
}

/// Lets the engine read and change the folder again: it has the same user as the steps.
/// `folder` must be a folder, since a symlink would be followed.
fn own(folder: &Path) -> io::Result<()> {
    let mode = fs::symlink_metadata(folder)?.mode();
    if mode & OWNER_ALL == OWNER_ALL {
        return Ok(());
    }
    fs::set_permissions(folder, Permissions::from_mode(mode | OWNER_ALL))
}

fn same_file(from: &Path, meta: &Metadata, to: &Path) -> io::Result<bool> {
    let there = match fs::symlink_metadata(to) {
        Ok(there) => there,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(false),
        Err(e) => return Err(e),
    };
    if !there.is_file() || there.len() != meta.len() || there.mode() != meta.mode() {
        return Ok(false);
    }
    let (mut a, mut b) = (File::open(from)?, File::open(to)?);
    let (mut left, mut right) = (Vec::new(), Vec::new());
    loop {
        left.clear();
        right.clear();
        (&mut a).take(CHUNK).read_to_end(&mut left)?;
        (&mut b).take(CHUNK).read_to_end(&mut right)?;
        if left != right {
            return Ok(false);
        }
        if left.is_empty() {
            return Ok(true);
        }
    }
}

const CHUNK: u64 = 64 * 1024;
