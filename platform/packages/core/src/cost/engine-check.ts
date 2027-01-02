// The cost of a ProvEx Engine run against the engine's own total (#121, design/ADR-C09 D3, D4).
// LiteLLM's spend is the only source of `cost_records`; what the engine counted is read here, for
// comparison, and goes nowhere else. The result is one run event per run, codes and amounts only.
import type { PlatformDatabase } from '../db/platform-database.js';
import type { RunEventV1Row } from '../db/schema.js';
import type { TenantScope } from '../db/tenant-scope.js';
import { fromMicros, isUsd, toMicros } from './money.js';

export type EngineCostResult = 'within' | 'above' | 'no_engine_total';

export interface EngineCostCheck {
  readonly runId: string;
  readonly result: EngineCostResult;
  /** The sum of the run's `cost_records`, as LiteLLM priced its calls. */
  readonly gatewayCostUsd: string;
  /** Left out when the engine gave no total. */
  readonly engineCostUsd?: string;
}

/** What one pass did. A run that failed has no event, so the next pass finds it again. */
export interface EngineCostPass {
  readonly checks: readonly EngineCostCheck[];
  readonly failures: readonly { readonly runId: string; readonly error: unknown }[];
}

/**
 * The runs to compare. `startedFrom`: as far back as the spend sync reads; the spend of an older run
 * may be incomplete, and a wrong result could not be taken back. `endedBy`: the settle window.
 */
export interface EngineCostWindow {
  readonly startedFrom: Date;
  readonly endedBy: Date;
}

/** Above: more than this share of what LiteLLM recorded. */
const LIMIT_PERCENT = 1n;
const ENGINE_ENDS: readonly string[] = ['agent_finished', 'agent_stopped', 'agent_failed'];

/** Compares two decimal amounts, in whole micro-dollars. */
export function compareEngineCost(gatewayUsd: string, engineUsd?: string): EngineCostResult {
  if (engineUsd === undefined) return 'no_engine_total';
  const gateway = toMicros(gatewayUsd);
  const difference = gateway - toMicros(engineUsd);
  const size = difference < 0n ? -difference : difference;
  return size * 100n > gateway * LIMIT_PERCENT ? 'above' : 'within';
}

/** What the engine's last event says the run cost, if it says so. */
function engineTotal(events: readonly RunEventV1Row[]): string | undefined {
  const end = events.find((e) => e.source === 'engine' && ENGINE_ENDS.includes(e.event_type));
  const total = (end?.payload as { cost_usd?: unknown } | undefined)?.cost_usd;
  return isUsd(total) ? total : undefined;
}

async function checkRun(scope: TenantScope, runId: string): Promise<EngineCostCheck> {
  const gatewayCostUsd = fromMicros(toMicros(await scope.costRecords.totalForRun(runId)));
  const total = engineTotal(await scope.runEventsV1.list(runId));
  const engineCostUsd = total === undefined ? undefined : fromMicros(toMicros(total));
  const result = compareEngineCost(gatewayCostUsd, engineCostUsd);
  await scope.runEvents.append(runId, 'engine_cost_checked', {
    result,
    gateway_cost_usd: gatewayCostUsd,
    ...(engineCostUsd === undefined ? {} : { engine_cost_usd: engineCostUsd }),
  });
  return {
    runId,
    result,
    gatewayCostUsd,
    ...(engineCostUsd === undefined ? {} : { engineCostUsd }),
  };
}

/**
 * Compares each engine run of the window that was not compared before. Call it under the spend sync
 * lock, which keeps it to once per run, after a sync that read its whole range. A call that the sync
 * read but skipped (logged there, e.g. an unknown model) is missing in the sum, and shows as `above`.
 * A run that fails holds up no other, and the results before it are not lost.
 */
export async function checkEngineCosts(
  db: PlatformDatabase,
  window: EngineCostWindow,
): Promise<EngineCostPass> {
  const checks: EngineCostCheck[] = [];
  const failures: { runId: string; error: unknown }[] = [];
  for (const { tenantId, runId } of await db.system.engineRunsWithoutCostCheck(window)) {
    try {
      checks.push(await checkRun(db.forTenant(tenantId), runId));
    } catch (error) {
      failures.push({ runId, error });
    }
  }
  return { checks, failures };
}
