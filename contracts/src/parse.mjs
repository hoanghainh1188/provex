// The only way into the contract types: schema first, then the invariants (ADR-C02 D2). The Rust
// side is engine/crates/provex-contract/src/parse.rs; parity/ checks that both agree.
import Ajv2020 from 'ajv/dist/2020.js';
import common from '../schema/common.schema.json' with { type: 'json' };
import runContract from '../schema/run-contract.v6.schema.json' with { type: 'json' };
import runEvent from '../schema/run-event.v1.schema.json' with { type: 'json' };
import { contractInvariants } from './invariants.mjs';

const describe = (detail) => {
  switch (detail.kind) {
    case 'json': return 'not JSON';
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
const ajv = new Ajv2020({ strict: true, discriminator: true, schemas: [common, runContract, runEvent] });
const validators = {
  contract: ajv.getSchema(runContract.$id),
  envelope: ajv.getSchema(`${runContract.$id}#/$defs/envelope`),
  event: ajv.getSchema(runEvent.$id),
};

// A byte order mark is kept, so JSON.parse refuses it as the Rust side does.
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function readJson(json) {
  if (typeof json !== 'string' && !(json instanceof Uint8Array)) {
    throw new TypeError('expected the JSON text or its UTF-8 bytes');
  }
  try {
    return JSON.parse(typeof json === 'string' ? json : utf8.decode(json));
  } catch {
    // The original error is dropped on purpose: its message quotes the document.
    throw new ParseError({ kind: 'json' });
  }
}

function parse(validate, json) {
  const document = readJson(json);
  if (!validate(document)) {
    // The last error is the one of the outermost keyword, e.g. a 'oneOf' after those of its branches.
    const { instancePath, keyword } = validate.errors.at(-1);
    throw new ParseError({ kind: 'schema', path: instancePath, keyword });
  }
  return document;
}

/** Only for a document that passed the schema, which limits how deep it goes. */
function deepFreeze(value) {
  if (value !== null && typeof value === 'object') Object.values(value).forEach(deepFreeze);
  return Object.freeze(value);
}

function checkInvariants(contract) {
  const code = contractInvariants(contract);
  if (code !== null) throw new ParseError({ kind: 'invariant', code });
}

export function parseContract(json) {
  const contract = parse(validators.contract, json);
  checkInvariants(contract);
  return deepFreeze(contract);
}

export function parseEnvelope(json) {
  const envelope = parse(validators.envelope, json);
  checkInvariants(envelope.contract);
  return deepFreeze(envelope);
}

export function parseEvent(json) {
  return deepFreeze(parse(validators.event, json));
}
