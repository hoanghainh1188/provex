// The signed form of a Run Contract (ADR-M22 section 2.2): the RFC 8785 canonical JSON of the
// contract without its signature, in UTF-8. Same canonicalisation module as the audit log and
// `config_hash` (ADR-M18).
import { createHash } from 'node:crypto';

import { canonicalJson } from '@provex/config';
import type { Envelope, RunContract as EngineRunContract } from '@provex/contracts';
import type { RunContract } from '@provex/platform-contracts';

/** Schema 6, for the ProvEx Engine (ADR-C06). Its type comes from `contracts/` only. */
export type {
  Envelope as EngineRunContractEnvelope,
  RunContract as EngineRunContract,
} from '@provex/contracts';

export type AnyRunContract = RunContract | EngineRunContract;

const utf8 = (value: unknown) => new Uint8Array(Buffer.from(canonicalJson(value), 'utf8'));

/** The exact bytes that are signed and hashed. */
export function runContractBytes(contract: AnyRunContract): Uint8Array {
  return utf8(contract);
}

/**
 * The file the engine reads: canonical JSON too, so the bytes of its `contract` field are the
 * signed bytes (ADR-C04 D2). Any other spelling is a `bad_signature` there.
 */
export function runContractEnvelopeBytes(envelope: Envelope): Uint8Array {
  return utf8({ contract: envelope.contract, signature: envelope.signature });
}

/** `contract_sha256`: SHA-256 of the canonical bytes, lowercase hex. */
export function runContractSha256(contract: AnyRunContract): string {
  return createHash('sha256').update(runContractBytes(contract)).digest('hex');
}
