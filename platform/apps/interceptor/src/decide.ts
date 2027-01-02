// What a model call may do (issue #122, design/ADR-C08 D2, D4, D7–D9). The run comes from the virtual key,
// the chain from the stored contract of that run; nothing comes from the agent's request but the
// model and the texts that are checked.
import { keyOwner, type KeyOwner } from '@provex/adapter-model-litellm';
import {
  BUILT_IN_INTERCEPTORS,
  CHAIN_MISMATCH,
  parseStoredContract,
  parseTenantId,
  resolveChain,
  RUN_NOT_ACTIVE,
  runChain,
  type GatewayDecision,
  type Interceptor,
  type InterceptorCall,
  type LogFields,
  type LogLevel,
  type PlatformDatabase,
  type TenantScope,
} from '@provex/core';
import { FINAL_RUN_STATUSES, type ProviderType } from '@provex/platform-contracts';

export interface GatewayCall extends Pick<InterceptorCall, 'hook' | 'model' | 'texts'> {
  readonly keyAlias: string | null;
  readonly teamId: string | null;
}

export type ServiceLog = (level: LogLevel, event: string, fields?: LogFields) => void;

export interface DecideDeps {
  readonly db: PlatformDatabase;
  /** Provider types by gateway model name, as the gateway is configured now. */
  readonly providerTypes: () => Promise<ReadonlyMap<string, ProviderType>>;
  readonly log: ServiceLog;
  /** The interceptors this service can run. Default: the built-in ones. */
  readonly registry?: readonly Interceptor[];
  readonly now?: () => Date;
}

/** `budgetMs`: the time the chain itself has. `signal`: aborted once the call is blocked as too late. */
export type Decide = (
  call: GatewayCall,
  limits: { readonly budgetMs: number; readonly signal?: AbortSignal },
) => Promise<GatewayDecision>;

const ALLOW: GatewayDecision = { outcome: 'allow' };
const NOT_ACTIVE: GatewayDecision = { outcome: 'deny', reason: RUN_NOT_ACTIVE };

const isOver = (status: string) => (FINAL_RUN_STATUSES as readonly string[]).includes(status);

/** An evaluation run has no chain (ADR-C08 D8). It is never a run of `runs`. */
async function evaluationRuns(scope: TenantScope, owner: KeyOwner): Promise<boolean> {
  if (owner.kind !== 'run') return false;
  const run = await scope.evaluationRuns.getById(owner.runId);
  return run?.status === 'queued' || run?.status === 'running';
}

export function createDecide(deps: DecideDeps): Decide {
  const { db, log } = deps;
  const registry = deps.registry ?? BUILT_IN_INTERCEPTORS;
  const now = deps.now ?? (() => new Date());

  const notActive = (fields: LogFields = {}) => {
    log('warn', 'interceptor.run_not_active', fields);
    return NOT_ACTIVE;
  };

  return async (call, { budgetMs, signal }) => {
    const { hook, model, texts } = call;
    const owner = keyOwner(call);
    if (owner === undefined) return notActive({ hook });
    const tenant = await db.system.getTenantBySlug(owner.tenantSlug);
    if (tenant === undefined) return notActive({ hook });
    const ids = { tenant_id: tenant.id, run_id: owner.runId, hook };

    const scope = db.forTenant(parseTenantId(tenant.id));
    const run = await scope.runs.getById(owner.runId);
    if (run === undefined) {
      return (await evaluationRuns(scope, owner)) ? ALLOW : notActive(ids);
    }
    if (isOver(run.status)) return notActive(ids);
    const stored = await scope.runContracts.getByRunId(run.id);
    const contract = parseStoredContract(stored?.contract_json);
    if (contract === undefined) return notActive(ids);
    // The contracts of OpenHands and OpenCode have no chain (ADR-C08 D8).
    if (contract.schema_version !== 6) return ALLOW;

    const chain = resolveChain(registry, contract.interceptors);
    if (chain === undefined) {
      log('error', 'interceptor.chain_mismatch', ids);
      return { outcome: 'deny', reason: CHAIN_MISMATCH };
    }
    const providerTypes = await deps.providerTypes();
    const { events, ...decision } = await runChain(
      chain,
      { hook, model, texts, contract, providerTypes },
      { budgetMs },
    );
    // The service has answered already: no event for a decision that LiteLLM never got.
    signal?.throwIfAborted();
    // Written before the answer: a decision without its event is not given.
    if (events.length > 0 && !(await scope.runEventsV1.recordInterceptors(run.id, events, now()))) {
      return notActive(ids);
    }
    return decision;
  };
}
