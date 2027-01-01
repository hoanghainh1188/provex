// T3 to T7 and S5 (plan, section 6), from the rows of a live run. Costs are whole pico-USD.
import { checkUsage } from './compare.js';
import type { Branch, CallKey, DriverRow, RecorderRow, SpendRow } from './types.js';

/** `pass: null` means the rows do not answer the question: never read it as a pass. */
export interface Verdict {
  readonly id: string;
  readonly pass: boolean | null;
  readonly detail: string;
}

export interface ScenarioPlan {
  readonly id: string;
  readonly branches: readonly string[];
  readonly conversations: number;
  readonly turns: number;
}

const MIN_CACHE_READ = 0.7;
const MAX_CACHE_READ_LOSS = 0.02;
const MAX_INPUT_COST_PERCENT = 102;
const MAX_SPEND_GAP_PERCENT = 1;
const MAX_OVERHEAD_MS = 150;
const MAX_PROVIDER_ERRORS = 0.05;
/** Errors of the provider, not of the path to it. */
const PROVIDER_BUSY = new Set(['RateLimited', 'Overloaded']);

/** Nearest-rank percentile. */
export function percentile(values: readonly number[], rank: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil((rank / 100) * sorted.length) - 1)] ?? Number.NaN;
}

const sum = (values: readonly number[]): number => values.reduce((total, v) => total + v, 0);
const mean = (values: readonly number[]): number => sum(values) / values.length;
const percent = (ratio: number): string => `${(ratio * 100).toFixed(2)}%`;
const callId = (key: CallKey): string =>
  [key.scenario, key.branch, key.conversation, key.turn, key.attempt].join('/');

interface BranchStats {
  readonly cacheRead: number;
  readonly misses: number;
  readonly inputCost: number;
}

/** The answered calls of each conversation, or null when a turn has no answer. */
function conversations(
  plan: ScenarioPlan,
  branch: string,
  rows: readonly DriverRow[],
): DriverRow[][] | null {
  const ok = rows.filter((r) => r.ok && r.scenario === plan.id && r.branch === branch);
  const out = Array.from({ length: plan.conversations }, (_, index) =>
    ok.filter((r) => r.conversation === index + 1).sort((a, b) => a.turn - b.turn),
  );
  const complete = out.every(
    (calls) =>
      calls.length === plan.turns && calls.every((c, index) => c.turn === index + 1 && c.usage),
  );
  return complete ? out : null;
}

function stats(calls: readonly (readonly DriverRow[])[]): BranchStats {
  const ratio = (conversation: readonly DriverRow[]): number => {
    const read = sum(conversation.map((c) => c.usage?.cache_read_input_tokens ?? 0));
    const rest = conversation.map(
      (c) => (c.usage?.input_tokens ?? 0) + (c.usage?.cache_creation_input_tokens ?? 0),
    );
    return read / (read + sum(rest));
  };
  return {
    cacheRead: mean(calls.map(ratio)),
    misses: calls.flat().filter((c) => c.turn > 1 && c.usage?.cache_read_input_tokens === 0).length,
    inputCost: sum(calls.flat().map((c) => c.input_cost_pusd)),
  };
}

function cacheVerdicts(plan: ScenarioPlan, rows: readonly DriverRow[]): Verdict[] {
  const direct = conversations(plan, 'a', rows);
  const a = direct && stats(direct);
  const out: Verdict[] = [
    {
      id: `A ${plan.id}`,
      pass: a ? a.cacheRead >= MIN_CACHE_READ : null,
      detail: a ? `cache read ${percent(a.cacheRead)}, misses ${a.misses}` : 'incomplete',
    },
  ];
  for (const branch of plan.branches.filter((b) => b !== 'a')) {
    const through = conversations(plan, branch, rows);
    const name = `${plan.id} ${branch}`;
    if (!a || !through) {
      for (const id of ['T3', 'T4', 'T5']) {
        out.push({ id: `${id} ${name}`, pass: null, detail: 'incomplete' });
      }
      continue;
    }
    const b = stats(through);
    out.push(
      {
        id: `T3 ${name}`,
        pass: b.cacheRead >= MIN_CACHE_READ && a.cacheRead - b.cacheRead <= MAX_CACHE_READ_LOSS,
        detail: `cache read ${percent(b.cacheRead)}, A ${percent(a.cacheRead)}`,
      },
      {
        id: `T4 ${name}`,
        pass: b.misses <= a.misses,
        detail: `misses ${b.misses}, A ${a.misses}`,
      },
      {
        id: `T5 ${name}`,
        pass: b.inputCost * 100 <= a.inputCost * MAX_INPUT_COST_PERCENT,
        detail: `input cost ${percent(b.inputCost / a.inputCost)} of A`,
      },
    );
  }
  return out;
}

/** S5 judges errors, not the cache. */
function replayVerdict(plan: ScenarioPlan, rows: readonly DriverRow[]): Verdict {
  const own = rows.filter((r) => r.scenario === plan.id);
  const refused = (branch: Branch): number =>
    own.filter((r) => r.branch === branch && r.error && !PROVIDER_BUSY.has(r.error.class)).length;
  const replayed = (branch: Branch): number =>
    Math.max(0, ...own.filter((r) => r.ok && r.branch === branch).map((r) => r.thinking_replayed));
  const complete = plan.branches.every((branch) => conversations(plan, branch, rows));
  const detail = `refused A ${refused('a')}, B ${refused('b')}; thinking blocks sent back A ${replayed('a')}, B ${replayed('b')}`;
  const pass = (): boolean | null => {
    if (refused('a') > 0) return null;
    if (refused('b') > 0) return false;
    return complete && replayed('a') > 0 && replayed('b') > 0 ? true : null;
  };
  return { id: plan.id, pass: pass(), detail };
}

/** T6, per conversation through the gateway: what LiteLLM stored against the cost of `usage`. */
function spendVerdict(
  driver: readonly DriverRow[],
  recorder: readonly RecorderRow[],
  spend: readonly SpendRow[],
): Verdict {
  const stored = new Map(spend.map((row) => [row.message_id, row.spend_pusd]));
  const messageOf = new Map(recorder.map((row) => [callId(row), row.message_id]));
  const totals = new Map<string, { cost: number; spend: number }>();
  let missing = 0;
  for (const call of driver.filter((r) => r.ok && r.branch !== 'a')) {
    const value = stored.get(messageOf.get(callId(call)) ?? '');
    if (value === undefined) {
      missing += 1;
      continue;
    }
    const name = `${call.scenario}/${call.branch}/${call.conversation}`;
    const before = totals.get(name) ?? { cost: 0, spend: 0 };
    totals.set(name, { cost: before.cost + call.total_cost_pusd, spend: before.spend + value });
  }
  const gaps = [...totals.values()].map(({ cost, spend: s }) => (Math.abs(s - cost) * 100) / cost);
  const worst = Math.max(0, ...gaps);
  return {
    id: 'T6',
    pass: missing > 0 || gaps.length === 0 ? null : worst <= MAX_SPEND_GAP_PERCENT,
    detail: `largest gap ${worst.toFixed(3)}% over ${gaps.length} conversations, ${missing} calls without a stored cost`,
  };
}

function overheadVerdict(recorder: readonly RecorderRow[]): Verdict {
  const calls = recorder.filter((r) => r.branch === 'b' && r.status === 200);
  const values = calls.flatMap((r) => (r.overhead_ms === null ? [] : [r.overhead_ms]));
  const p95 = percentile(values, 95);
  return {
    id: 'T7',
    pass: values.length === 0 || values.length < calls.length ? null : p95 <= MAX_OVERHEAD_MS,
    detail: `p95 ${p95} ms, p50 ${percentile(values, 50)} ms, ${values.length} of ${calls.length} calls report it`,
  };
}

/** Which branch got which error: a gateway's own 500 is no fault of the provider. */
function kinds(failed: readonly DriverRow[]): string {
  const counts = new Map<string, number>();
  for (const row of failed) {
    const name = [row.branch, row.error?.class, row.error?.status]
      .filter((v) => v != null)
      .join(' ');
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts].map(([name, count]) => `; ${name} ${count}`).join('');
}

/** Without this, a gateway that skips the guardrail would pass branch C by repeating branch B. */
export function guardrailVerdict(
  guardrailCalls: number | null,
  recorder: readonly RecorderRow[],
): Verdict {
  const calls = recorder.filter((row) => row.branch === 'c').length;
  return {
    id: 'guardrail sees every call',
    pass: guardrailCalls === null ? null : guardrailCalls === calls,
    detail: `${guardrailCalls ?? 'unknown'} guardrail calls, ${calls} calls on branch c`,
  };
}

/** Section 6, reported without a threshold: the whole time of an answered call. */
export function latency(recorder: readonly RecorderRow[]): string[] {
  const times = (branch: Branch): number[] =>
    recorder.filter((r) => r.branch === branch && r.status === 200).map((r) => r.duration_ms);
  const lines = (['a', 'b', 'c'] as const).map((branch) => {
    const own = times(branch);
    return `${branch}: p50 ${percentile(own, 50)} ms, p95 ${percentile(own, 95)} ms, ${own.length} calls`;
  });
  // Only S1 runs on c, so only S1 may be compared.
  const scenarios = new Set(recorder.filter((r) => r.branch === 'c').map((r) => r.scenario));
  const shared = (branch: Branch, rank: number): number =>
    percentile(
      recorder
        .filter((r) => r.branch === branch && r.status === 200 && scenarios.has(r.scenario))
        .map((r) => r.duration_ms),
      rank,
    );
  const gap = (rank: number): number => shared('c', rank) - shared('b', rank);
  return [...lines, `c slower than b: p50 ${gap(50)} ms, p95 ${gap(95)} ms`];
}

/** Section 7, conclusion 1: too many provider errors, or rows that contradict each other. */
function soundness(driver: readonly DriverRow[], recorder: readonly RecorderRow[]): Verdict[] {
  const failed = driver.filter((r) => r.error && (r.error.retryable || r.error.status === 529));
  const share = failed.length / Math.max(1, driver.length);
  const raw = new Map(recorder.map((row) => [callId(row), row.usage]));
  const differing = driver.filter(
    (r) => r.ok && checkUsage(raw.get(callId(r)), r.usage).length > 0,
  );
  return [
    {
      id: 'provider errors',
      pass: share <= MAX_PROVIDER_ERRORS,
      detail: `${failed.length} of ${driver.length} calls${kinds(failed)}`,
    },
    {
      id: 'usage seen by the engine',
      pass: differing.length === 0,
      detail: `${differing.length} of ${driver.length} calls differ from the recorder`,
    },
  ];
}

export function analyze(
  plans: readonly ScenarioPlan[],
  driver: readonly DriverRow[],
  recorder: readonly RecorderRow[],
  spend: readonly SpendRow[],
): Verdict[] {
  return [
    ...soundness(driver, recorder),
    ...plans.flatMap((plan) =>
      plan.id === 'S5' ? [replayVerdict(plan, driver)] : cacheVerdicts(plan, driver),
    ),
    spendVerdict(driver, recorder, spend),
    overheadVerdict(recorder),
  ];
}
