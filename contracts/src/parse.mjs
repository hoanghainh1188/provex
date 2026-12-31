// The only way into the contract types: schema first, then the invariants (ADR-C02 D2). The Rust
// side is engine/crates/provex-contract/src/parse.rs; parity/ checks that both agree.
import Ajv2020 from 'ajv/dist/2020.js';
import engineApi from '../schema/engine-api.v1.schema.json' with { type: 'json' };
import common from '../schema/common.schema.json' with { type: 'json' };
import runContract from '../schema/run-contract.v6.schema.json' with { type: 'json' };
import runEvent from '../schema/run-event.v1.schema.json' with { type: 'json' };
import { contractInvariants, engineApiInvariants } from './invariants.mjs';

const describe = (detail) => {
  switch (detail.kind) {
    case 'json': return 'not JSON';
    case 'size': return `larger than ${detail.max_bytes} bytes`;
    case 'schema': return `schema: ${detail.keyword} at '${detail.path}'`;
    case 'invariant': return `invariant ${detail.code} is broken`;
    default: throw new TypeError('unknown kind of ParseError');
  }
};

/** Why a document was refused. It never holds content of the document, so it is safe to log. */
export class ParseError extends Error {
  name = 'ParseError';

  constructor(detail) {
    super(describe(detail));
    this.detail = Object.freeze({ ...detail });
  }
}

// It stops at the first error: with allErrors, a hostile document could make it work for long.
const ajv = new Ajv2020({
  strict: true,
  discriminator: true,
  // Not a check of ajv: it is done before the JSON is read, see parseBody.
  keywords: [{ keyword: 'x-max-bytes', schemaType: 'number' }],
  schemas: [common, runContract, runEvent, engineApi],
});
const validators = {
  contract: ajv.getSchema(runContract.$id),
  envelope: ajv.getSchema(`${runContract.$id}#/$defs/envelope`),
  event: ajv.getSchema(runEvent.$id),
};

const bodies = Object.entries(engineApi.$defs).filter(([, schema]) => 'x-max-bytes' in schema);
/** The largest body of each document of the Engine API, in UTF-8 bytes. */
export const ENGINE_API_MAX_BYTES = Object.freeze(
  Object.fromEntries(bodies.map(([name, schema]) => [name, schema['x-max-bytes']])),
);
const bodyValidators = Object.fromEntries(
  bodies.map(([name]) => [name, ajv.getSchema(`${engineApi.$id}#/$defs/${name}`)]),
);

// A byte order mark is kept, so JSON.parse refuses it as the Rust side does.
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function checkInput(json) {
  if (typeof json !== 'string' && !(json instanceof Uint8Array)) {
    throw new TypeError('expected the JSON text or its UTF-8 bytes');
  }
}

/** Returns the text as well, because parsing hides how a string was spelled. */
function readJson(json) {
  checkInput(json);
  try {
    const text = typeof json === 'string' ? json : utf8.decode(json);
    return { text, document: JSON.parse(text) };
  } catch {
    // The original error is dropped on purpose: its message quotes the document.
    throw new ParseError({ kind: 'json' });
  }
}

function checkSchema(validate, document) {
  if (!validate(document)) {
    // The last error is the one of the outermost keyword, e.g. a 'oneOf' after those of its branches.
    const { instancePath, keyword } = validate.errors.at(-1);
    throw new ParseError({ kind: 'schema', path: instancePath, keyword });
  }
}

function parse(validate, json) {
  const { document } = readJson(json);
  checkSchema(validate, document);
  return document;
}

/** Only for a document that passed the schema, which limits how deep it goes. */
function deepFreeze(value) {
  if (value !== null && typeof value === 'object') Object.values(value).forEach(deepFreeze);
  return Object.freeze(value);
}

function refuseBroken(code) {
  if (code !== null) throw new ParseError({ kind: 'invariant', code });
}

export function parseContract(json) {
  const contract = parse(validators.contract, json);
  refuseBroken(contractInvariants(contract));
  return deepFreeze(contract);
}

export function parseEnvelope(json) {
  const envelope = parse(validators.envelope, json);
  refuseBroken(contractInvariants(envelope.contract));
  return deepFreeze(envelope);
}

export function parseEvent(json) {
  return deepFreeze(parse(validators.event, json));
}

/**
 * Whether a string in the JSON has half of a surrogate pair, e.g. because a text was cut inside an
 * emoji. The Rust side cannot hold such a string, so the sender has to learn it here.
 */
function hasHalfSurrogate(text, document) {
  if (!text.isWellFormed()) return true;
  // Only an escape can still bring one in. Most bodies have none, and need no second look.
  if (!/\\u[dD][89a-fA-F]/.test(text)) return false;
  const stack = [document];
  while (stack.length > 0) {
    const value = stack.pop();
    if (typeof value === 'string' && !value.isWellFormed()) return true;
    if (value !== null && typeof value === 'object') {
      for (const [key, item] of Object.entries(value)) stack.push(key, item);
    }
  }
  return false;
}

/** One body of the Engine API: its size, then the schema, then A1 to A3. */
function parseBody(name, json) {
  checkInput(json);
  const max = ENGINE_API_MAX_BYTES[name];
  const bytes = typeof json === 'string' ? Buffer.byteLength(json) : json.byteLength;
  if (bytes > max) throw new ParseError({ kind: 'size', max_bytes: max });
  const { text, document: body } = readJson(json);
  if (hasHalfSurrogate(text, body)) throw new ParseError({ kind: 'json' });
  checkSchema(bodyValidators[name], body);
  refuseBroken(engineApiInvariants(name, body));
  return deepFreeze(body);
}

export const parseStartRequest = (json) => parseBody('start_request', json);
export const parsePollRequest = (json) => parseBody('poll_request', json);
export const parsePollResponse = (json) => parseBody('poll_response', json);
export const parseStepResult = (json) => parseBody('step_result', json);
export const parseStopRequest = (json) => parseBody('stop_request', json);
export const parseRunResult = (json) => parseBody('run_result', json);
