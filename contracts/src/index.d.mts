// Written by hand: the types of index.mjs. test/types.ts proves that they are usable.
import type { Envelope, RunContract, RunEvent } from '../generated/types.js';

export type * from '../generated/types.js';

export type InvariantCode =
  | 'I1' | 'I2' | 'I3' | 'I4' | 'I5' | 'I6' | 'I7' | 'I8' | 'I9' | 'I10' | 'I11' | 'I12';

/** Why a document was refused. */
export type ParseErrorDetail =
  /** Not JSON, or bytes that are not UTF-8. */
  | { readonly kind: 'json' }
  /**
   * JSON of the wrong shape. Holds the first error only: a JSON Pointer to the refused value, whose
   * fields are names from the schema, and the schema keyword that refused it, e.g. `pattern`.
   */
  | { readonly kind: 'schema'; readonly path: string; readonly keyword: string }
  /** A Run Contract that breaks a rule the schema cannot express (README section 4). */
  | { readonly kind: 'invariant'; readonly code: InvariantCode };

/** A refused document. It never holds content of the document, so it is safe to log. */
export class ParseError extends Error {
  constructor(detail: ParseErrorDetail);
  readonly name: 'ParseError';
  readonly detail: ParseErrorDetail;
}

/**
 * Parses a Run Contract and checks the schema and I1 to I12.
 *
 * It does not check a signature, nor whether the contract is valid now. The result is frozen.
 * @throws {ParseError} when the document is refused
 */
export function parseContract(json: string | Uint8Array): RunContract;

/**
 * Parses a contract with its signature. It checks what `parseContract` checks; the caller still
 * has to verify the signature. The result is frozen.
 * @throws {ParseError} when the document is refused
 */
export function parseEnvelope(json: string | Uint8Array): Envelope;

/**
 * Parses a Run Event and checks the schema. The result is frozen.
 * @throws {ParseError} when the document is refused
 */
export function parseEvent(json: string | Uint8Array): RunEvent;
