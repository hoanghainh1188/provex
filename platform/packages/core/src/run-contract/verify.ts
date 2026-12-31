// Verifying a Run Contract (runner side, design/D-03 section 8, D-08 C02 AC2, ADR-M22 section
// 2.4). The runner refuses a contract that is malformed, badly signed, not in the database,
// different from the stored one, not yet valid, expired, revoked, or for a run that already left
// `queued`. The signature is checked first, so a forged tenant ID never reaches the database.
//
// Key rotation: the signature names its key version (`vault:v<N>:`) and is checked with that
// version's public key, so contracts signed before a rotation still verify until they expire.
//
// Schemas 3 to 5 are for OpenHands and OpenCode, schema 6 for the ProvEx Engine (ADR-C06 D2). The
// first checks of schema 6 are in `engine-envelope.ts`; those with the database are the same.
import {
  isToolPermission,
  parseRunContractEnvelope,
  type ToolGrant,
  type RunContractRejectReason,
  type RunContractVerifier,
} from '@provex/platform-contracts';
import type { MessageKey } from '@provex/messages';

import type { PlatformDatabase } from '../db/platform-database.js';
import type { Run } from '../db/schema.js';
import { isUuid, parseTenantId } from '../db/tenant-id.js';
import type { TenantScope } from '../db/tenant-scope.js';
import { loadEffectiveConfig } from '../registry/effective-config.js';
import {
  runContractBytes,
  runContractSha256,
  type AnyRunContract,
  type EngineRunContract,
} from './canonical.js';
import {
  needsEngineReader,
  readEngineEnvelope,
  type RefusedEnvelope,
  type SignedContract,
} from './engine-envelope.js';

export interface VerifyDeps {
  readonly verifier: RunContractVerifier;
  /**
   * X04 (ADR-M69 §2.6): true when this runner can enforce every tool grant of the contract (the
   * run's gateway and its configuration). Default: no runner can, so a contract with a grant is
   * refused (`tool_not_enforceable`) until the runner wires the gateway (X04 PR 2).
   */
  readonly toolGrantsEnforceable?: (grants: readonly ToolGrant[]) => boolean;
  /**
   * ADR-C06 D4: true when the gateway applies exactly this chain of a contract v6. Default: no
   * runner can (`interceptor_not_enforceable`).
   */
  readonly interceptorsEnforceable?: (chain: EngineRunContract['interceptors']) => boolean;
  /**
   * ADR-C06 D4: true when the platform writes nothing of this run to the Git host. Only such a run
   * may have an empty interceptor chain. Default: false. Nothing sets it before #125.
   */
  readonly shadowRun?: boolean;
  /** Default: `new Date()`. */
  readonly now?: () => Date;
}

export type RunContractVerification =
  | { readonly ok: true; readonly contract: AnyRunContract; readonly run: Run }
  | {
      readonly ok: false;
      readonly reason: RunContractRejectReason;
      /** Set when the contract names a run of this platform; the rejection is then recorded. */
      readonly runId?: string;
    };

/**
 * Checks a contract envelope received from the worker. Never throws for a bad contract: it returns
 * a reject reason. It throws only when the check itself cannot run (database or OpenBao down).
 * For a known run, the result is recorded as a run event (`contract_accepted` or
 * `contract_rejected`) and, for a rejection, as the audit event `run.contract_rejected`.
 */
export async function verifyRunContract(
  db: PlatformDatabase,
  envelope: unknown,
  deps: VerifyDeps,
): Promise<RunContractVerification> {
  const read = needsEngineReader(envelope)
    ? await readEngineEnvelope(envelope, deps.verifier)
    : await readEnvelope(envelope, deps.verifier);
  if (!read.ok) return refuseEarly(db, read.reason, read.signed);
  const { contract, signature, keyVersion } = read;

  const scope = db.forTenant(parseTenantId(contract.tenant_id));
  const stored = await scope.runContracts.getByRunId(contract.run_id);
  if (!stored) return { ok: false, reason: 'unknown_contract' };

  const reject = (reason: RunContractRejectReason) =>
    recordRejection(scope, contract.run_id, reason);
  if (
    stored.contract_sha256 !== runContractSha256(contract) ||
    stored.signature !== signature ||
    stored.key_version !== keyVersion
  ) {
    return reject('mismatch');
  }

  const { config } = await loadEffectiveConfig(scope.projectConfigs, contract.project_id);
  const now = (deps.now ? deps.now() : new Date()).getTime();
  const skewMs = config.run.contract_clock_skew_seconds * 1000;
  if (now < Date.parse(contract.issued_at) - skewMs) return reject('not_yet_valid');
  // Expiry has no tolerance (ADR-M22 section 2.4).
  if (now >= Date.parse(contract.expires_at)) return reject('expired');
  if (stored.revoked_at !== null) return reject('revoked');

  const run = await scope.runs.getById(contract.run_id);
  if (run?.status !== 'queued') return reject('run_not_startable');

  // The runner never opens more than the contract asks for, and never less (ADR-M69 §2.6).
  const grants: AnyGrants = contract.tool_grants ?? [];
  if (
    grants.length > 0 &&
    !(isKnownGrants(grants) && (deps.toolGrantsEnforceable?.(grants) ?? false))
  ) {
    return reject('tool_not_enforceable');
  }

  if (contract.schema_version === 6) {
    if (!chainEnforceable(contract.interceptors, deps)) {
      return reject('interceptor_not_enforceable');
    }
    // The engine's gate keeps the run in `repo_path` (ADR-C05 D9).
  } else if (
    // O06 (ADR-M106 §2.4): only the OpenHands adapter works in the project's folder; any other
    // adapter would run in the whole repository and read other packages' instructions.
    (contract.repo_path ?? '') !== '' &&
    contract.agent_adapter !== 'openhands'
  ) {
    return reject('folder_not_enforceable');
  }

  await scope.runEvents.append(run.id, 'contract_accepted', {
    contract_sha256: stored.contract_sha256,
    key_version: stored.key_version,
  });
  return { ok: true, contract, run };
}

/**
 * A refusal before the stored contract was read. It is recorded when the platform signed exactly
 * this contract for a run it has: the signature is verified, and it is the stored one.
 */
async function refuseEarly(
  db: PlatformDatabase,
  reason: RunContractRejectReason,
  signed: SignedContract | undefined,
): Promise<RunContractVerification> {
  const { tenant_id: tenantId, run_id: runId } = signed?.contract ?? {};
  if (!signed || !isUuid(tenantId) || !isUuid(runId)) return { ok: false, reason };
  const scope = db.forTenant(parseTenantId(tenantId));
  const stored = await scope.runContracts.getByRunId(runId);
  if (stored?.signature !== signed.signature) return { ok: false, reason };
  return recordRejection(scope, runId, reason);
}

type ReadEnvelope =
  | {
      readonly ok: true;
      readonly contract: AnyRunContract;
      readonly signature: string;
      readonly keyVersion: number;
    }
  | RefusedEnvelope;

/** Schemas 3 to 5: shape, signature, then the version (ADR-M22 section 2.4, ADR-C06 D2). */
async function readEnvelope(
  envelope: unknown,
  verifier: RunContractVerifier,
): Promise<ReadEnvelope> {
  const parsed = parseRunContractEnvelope(envelope);
  if (!parsed) return { ok: false, reason: 'malformed' };
  if (!(await verifier.verify(runContractBytes(parsed.contract), parsed.signature))) {
    return { ok: false, reason: 'bad_signature' };
  }
  if (parsed.contract.schema_version === 2) {
    const signed = { contract: { ...parsed.contract }, signature: parsed.signature };
    return { ok: false, reason: 'schema_unsupported', signed };
  }
  return { ok: true, ...parsed };
}

type AnyGrants = readonly ToolGrant[] | EngineRunContract['tool_grants'];

/** False when a grant has a permission this platform cannot enforce yet (`search_knowledge`). */
function isKnownGrants(grants: AnyGrants): grants is readonly ToolGrant[] {
  return grants.every((grant) => grant.permissions.every(isToolPermission));
}

/** An empty chain only for a shadow run; any other chain only when all of it is applied. */
function chainEnforceable(chain: EngineRunContract['interceptors'], deps: VerifyDeps): boolean {
  if (chain.length === 0) return deps.shadowRun === true;
  return deps.interceptorsEnforceable?.(chain) ?? false;
}

async function recordRejection(
  scope: TenantScope,
  runId: string,
  reason: RunContractRejectReason,
): Promise<RunContractVerification> {
  await scope.transaction(async (trx) => {
    await trx.runEvents.append(runId, 'contract_rejected', { reason });
    await trx.audit.append({
      action: 'run.contract_rejected',
      actorType: 'system',
      actorId: null,
      entityId: runId,
      payload: { reason },
    });
  });
  return { ok: false, reason, runId };
}

/** Catalog key of each reject reason, for the runner's messages (NFR-08). */
export const RUN_CONTRACT_REJECT_MESSAGES = {
  malformed: 'run_contract.reject.malformed',
  bad_signature: 'run_contract.reject.bad_signature',
  unknown_contract: 'run_contract.reject.unknown_contract',
  mismatch: 'run_contract.reject.mismatch',
  not_yet_valid: 'run_contract.reject.not_yet_valid',
  expired: 'run_contract.reject.expired',
  revoked: 'run_contract.reject.revoked',
  run_not_startable: 'run_contract.reject.run_not_startable',
  tool_not_enforceable: 'run_contract.reject.tool_not_enforceable',
  folder_not_enforceable: 'run_contract.reject.folder_not_enforceable',
  schema_unsupported: 'run_contract.reject.schema_unsupported',
  fingerprint_mismatch: 'run_contract.reject.fingerprint_mismatch',
  interceptor_not_enforceable: 'run_contract.reject.interceptor_not_enforceable',
} as const satisfies Record<RunContractRejectReason, MessageKey>;
