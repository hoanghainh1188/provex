// The verdict of the TypeScript parser on a document, in the words of "_expect" in the fixtures:
// "pass", "json", "size", "schema" or an invariant code. The Rust side is
// engine/crates/provex-contract/examples/verdicts.rs.
import { readFileSync, readdirSync } from 'node:fs';
import * as contracts from '@provex/contracts';

const { ParseError } = contracts;
const PARSERS = {
  contract: contracts.parseContract,
  envelope: contracts.parseEnvelope,
  event: contracts.parseEvent,
  start_request: contracts.parseStartRequest,
  poll_request: contracts.parsePollRequest,
  poll_response: contracts.parsePollResponse,
  step_result: contracts.parseStepResult,
  stop_request: contracts.parseStopRequest,
  run_result: contracts.parseRunResult,
};

export function verdict(kind, json) {
  try {
    PARSERS[kind](json);
    return 'pass';
  } catch (error) {
    if (!(error instanceof ParseError)) throw error;
    return error.detail.kind === 'invariant' ? error.detail.code : error.detail.kind;
  }
}

/** Every shared fixture, without its "_expect". */
export function fixtures() {
  return ['valid', 'invalid'].flatMap((dir) => {
    const folder = new URL(`../fixtures/${dir}/`, import.meta.url);
    return readdirSync(folder).sort().map((name) => {
      const { _expect, ...document } = JSON.parse(readFileSync(new URL(name, folder), 'utf8'));
      // An invalid fixture without "_expect" expects nothing, so it can never look right.
      return { dir, name, kind: name.split(/[-.]/)[0], expect: dir === 'valid' ? 'pass' : _expect, document };
    });
  });
}
