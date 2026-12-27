//! Prints the verdict of the Rust parser on each document it reads, for `contracts/parity`.
//!
//! Every line of stdin is a kind (`contract`, `envelope` or `event`), a tab, and a document. Every
//! line of stdout is the verdict: `pass`, `json`, `schema`, `types` or an invariant code.

use provex_contract::{ParseError, parse_contract, parse_envelope, parse_event};
use std::io::{self, BufRead, BufWriter, Write};

fn main() -> io::Result<()> {
    let mut out = BufWriter::new(io::stdout().lock());
    for line in io::stdin().lock().lines() {
        writeln!(out, "{}", verdict(&line?)?)?;
    }
    out.flush()
}

fn verdict(line: &str) -> io::Result<&'static str> {
    let (kind, json) = line
        .split_once('\t')
        .ok_or_else(|| io::Error::other("a line has no tab"))?;
    let result = match kind {
        "contract" => parse_contract(json.as_bytes()).map(drop),
        "envelope" => parse_envelope(json.as_bytes()).map(drop),
        "event" => parse_event(json.as_bytes()).map(drop),
        _ => return Err(io::Error::other("a line has an unknown kind")),
    };
    Ok(match result {
        Ok(()) => "pass",
        Err(ParseError::Json { .. }) => "json",
        Err(ParseError::Schema { .. }) => "schema",
        Err(ParseError::Types) => "types",
        Err(ParseError::Invariant(invariant)) => invariant.code(),
    })
}
