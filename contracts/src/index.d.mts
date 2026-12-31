// Written by hand: the types of index.mjs. test/types.ts proves that they are usable.
import type {
  Envelope, PollRequest, PollResponse, RunContract, RunEvent, RunResult, StartRequest, StepResult, StopRequest,
} from '../generated/types.js';

export type * from '../generated/types.js';

export type InvariantCode =
  | 'I1' | 'I2' | 'I3' | 'I4' | 'I5' | 'I6' | 'I7' | 'I8' | 'I9' | 'I10' | 'I11' | 'I12'
  | 'A1' | 'A2' | 'A3';

/** Why a document was refused. */
export type ParseErrorDetail =
  /** Not JSON, or bytes that are not UTF-8. */
  | { readonly kind: 'json' }
  /** A body of the Engine API that is larger than its schema allows. It was not read. */
  | { readonly kind: 'size'; readonly max_bytes: number }
  /**
   * JSON of the wrong shape. Holds the first error only: a JSON Pointer to the refused value, whose
   * fields are names from the schema, and the schema keyword that refused it, e.g. `pattern`.
   */
  | { readonly kind: 'schema'; readonly path: string; readonly keyword: string }
  /** A document that breaks a rule the schema cannot express (README sections 4 and 7). */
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

/** The names of the Engine API bodies in the schema. */
export type EngineApiBody =
  | 'start_request' | 'poll_request' | 'poll_response' | 'step_result' | 'stop_request' | 'run_result';

/**
 * The largest body of each kind in UTF-8 bytes. Stop reading a request or an answer there; the
 * parse functions check it again.
 */
export const ENGINE_API_MAX_BYTES: Readonly<Record<EngineApiBody, number>>;

/*
 * The bodies of the Engine API (README section 7). Each function checks the size, the schema and
 * A1 to A3, and throws a ParseError when the body is refused. The results are frozen. They hold
 * client data, and the start request the virtual key: never log them.
 */

/** The envelope inside is only text here: read it with `parseEnvelope` and check its signature. */
export function parseStartRequest(json: string | Uint8Array): StartRequest;
export function parsePollRequest(json: string | Uint8Array): PollRequest;
/** The caller still has to check that the events belong to the run and continue the stored `seq`. */
export function parsePollResponse(json: string | Uint8Array): PollResponse;
export function parseStepResult(json: string | Uint8Array): StepResult;
export function parseStopRequest(json: string | Uint8Array): StopRequest;
export function parseRunResult(json: string | Uint8Array): RunResult;
