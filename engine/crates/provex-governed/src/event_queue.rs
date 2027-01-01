//! The file the engine's Run Events wait in until the runner has them (ADR-C05 D6): one event per
//! line, only ever added to, kept for the whole run.

use std::fs::{File, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

use provex_contract::{RunEvent, Uuid, parse_event};
use serde::Deserialize;

use crate::events::{EventsError, RunIds};

#[derive(Debug)]
pub(crate) struct EventQueue {
    file: File,
    events: Vec<RunEvent>,
    /// A write failed, so the end of the file is unknown until it is read again.
    broken: bool,
}

/// What every stored event must have, whatever its type.
#[derive(Deserialize)]
struct Header {
    run_id: Uuid,
    tenant_id: Uuid,
    correlation_id: Uuid,
    seq: u64,
    source: String,
}

impl EventQueue {
    /// Opens the queue of the run `ids`, or starts it. What a cut write left behind is removed.
    pub(crate) fn open(path: &Path, ids: &RunIds) -> Result<Self, EventsError> {
        let mut file = OpenOptions::new()
            .read(true)
            .append(true)
            .create(true)
            .open(path)?;
        let mut bytes = Vec::new();
        file.read_to_end(&mut bytes)?;
        let whole = bytes
            .iter()
            .rposition(|&b| b == b'\n')
            .map_or(0, |end| end + 1);
        if whole < bytes.len() {
            file.set_len(whole as u64)?;
        }
        let events = bytes[..whole]
            .split_inclusive(|&b| b == b'\n')
            .enumerate()
            .map(|(at, line)| stored(line, at as u64 + 1, ids))
            .collect::<Result<_, _>>()?;
        // A line read here may not be on the disk yet, and nor may the file's name.
        file.sync_all()?;
        File::open(folder_of(path))?.sync_all()?;
        Ok(Self {
            file,
            events,
            broken: false,
        })
    }

    pub(crate) fn events(&self) -> &[RunEvent] {
        &self.events
    }

    /// Adds `events` in one write, and returns once they are on the disk.
    pub(crate) fn append(&mut self, events: Vec<RunEvent>) -> Result<(), EventsError> {
        if self.broken {
            return Err(EventsError::Broken);
        }
        let mut lines = Vec::new();
        for event in &events {
            serde_json::to_writer(&mut lines, event).map_err(|_| EventsError::Invalid)?;
            lines.push(b'\n');
        }
        let written = self
            .file
            .write_all(&lines)
            .and_then(|()| self.file.sync_data());
        if let Err(error) = written {
            self.broken = true;
            return Err(error.into());
        }
        self.events.extend(events);
        Ok(())
    }
}

fn folder_of(path: &Path) -> PathBuf {
    match path.parent() {
        Some(folder) if !folder.as_os_str().is_empty() => folder.to_path_buf(),
        _ => PathBuf::from("."),
    }
}

/// The event of line `number`, when it is this run's and the next one.
fn stored(line: &[u8], number: u64, ids: &RunIds) -> Result<RunEvent, EventsError> {
    let corrupt = || EventsError::Corrupt { line: number };
    let event = parse_event(line).map_err(|_| corrupt())?;
    let header: Header = serde_json::from_slice(line).map_err(|_| corrupt())?;
    let of_this_run = header.run_id == ids.run_id
        && header.tenant_id == ids.tenant_id
        && header.correlation_id == ids.correlation_id;
    if !of_this_run || header.seq != number || header.source != "engine" {
        return Err(corrupt());
    }
    Ok(event)
}
