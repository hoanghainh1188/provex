// The first checks of a Run Contract v6 at the runner (ADR-C06 D5), in the order of the engine
// (engine/crates/provex-governed), so a bad contract gets the same reason on both sides: shape of
// the envelope, signature, version, contract, adapter. Nothing unsigned is read.
import { canonicalJson } from '@provex/config';
import { parseContract, ParseError } from '@provex/contracts';
import {
  RUN_CONTRACT_SCHEMA_VERSIONS,
  signatureKeyVersion,
  type RunContractRejectReason,
  type RunContractVerifier,
} from '@provex/platform-contracts';

import type { EngineRunContract } from './canonical.js';

/** The versions `parseRunContractEnvelope` reads. */
const OLDER_SCHEMAS: readonly unknown[] = RUN_CONTRACT_SCHEMA_VERSIONS;

/** A contract that is refused although the platform signed it. Only its signature is known good. */
export interface SignedContract {
  readonly contract: Readonly<Record<string, unknown>>;
  readonly signature: string;
}

export interface RefusedEnvelope {
  readonly ok: false;
  readonly reason: RunContractRejectReason;
  /** Set once the signature holds: the caller then records the refusal at the run. */
  readonly signed?: SignedContract;
}

export type ReadEngineEnvelope =
  | {
      readonly ok: true;
      readonly contract: EngineRunContract;
      readonly signature: string;
      readonly keyVersion: number;
    }
  | RefusedEnvelope;

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** True for a whole `schema_version` that is not one of the older schemas: 6, or unknown. */
export function needsEngineReader(envelope: unknown): boolean {
  if (!isObject(envelope) || !isObject(envelope.contract)) return false;
  const version = envelope.contract.schema_version;
  return Number.isInteger(version) && !OLDER_SCHEMAS.includes(version);
}

const refuse = (reason: RunContractRejectReason, signed?: SignedContract): RefusedEnvelope => ({
  ok: false,
  reason,
  ...(signed ? { signed } : {}),
});

export async function readEngineEnvelope(
  envelope: unknown,
  verifier: RunContractVerifier,
): Promise<ReadEngineEnvelope> {
  if (!isObject(envelope) || !isObject(envelope.contract)) return refuse('malformed');
  const keyVersion = signatureKeyVersion(envelope.signature);
  if (Object.keys(envelope).length !== 2 || keyVersion === undefined) return refuse('malformed');
  const signature = envelope.signature as string;

  const text = canonicalText(envelope.contract);
  if (text === undefined) return refuse('malformed');
  if (!(await verifier.verify(new Uint8Array(Buffer.from(text, 'utf8')), signature))) {
    return refuse('bad_signature');
  }
  const signed = { contract: envelope.contract, signature };
  if (envelope.contract.schema_version !== 6) return refuse('schema_unsupported', signed);

  const contract = parsed(text);
  if (typeof contract === 'string') return refuse(contract, signed);
  if (contract.agent.adapter !== 'provex-engine') return refuse('mismatch', signed);
  return { ok: true, contract, signature, keyVersion };
}

/** Undefined for a value that has no canonical JSON, such as a number that is not finite. */
function canonicalText(value: unknown): string | undefined {
  try {
    return canonicalJson(value);
  } catch (error) {
    if (error instanceof TypeError) return undefined;
    throw error;
  }
}

function parsed(text: string): EngineRunContract | 'fingerprint_mismatch' | 'malformed' {
  try {
    return parseContract(text);
  } catch (error) {
    if (!(error instanceof ParseError)) throw error;
    const { detail } = error;
    return detail.kind === 'invariant' && detail.code === 'I3'
      ? 'fingerprint_mismatch'
      : 'malformed';
  }
}
