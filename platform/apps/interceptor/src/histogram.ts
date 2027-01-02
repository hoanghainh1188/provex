// How long the service takes to decide (issue #122, design/ADR-C08 D9): a cumulative histogram in the
// Prometheus text format. Labels are codes only.
import type { GatewayDecision, LlmHook } from '@provex/core';

/** `failed`: no decision was made, so the call was blocked. */
export type ChainOutcome = GatewayDecision['outcome'] | 'failed';

/** 300 ms is the budget of the SPEC for what the interceptors add to a call (p95). */
const BUCKETS_MS = [5, 10, 25, 50, 100, 200, 300, 500, 1_000, 2_500] as const;
const NAME = 'provex_interceptor_chain_ms';

interface Series {
  readonly buckets: readonly number[];
  readonly count: number;
  readonly sum: number;
}
const EMPTY: Series = { buckets: BUCKETS_MS.map(() => 0), count: 0, sum: 0 };

export class ChainHistogram {
  readonly #series = new Map<string, Series>();

  observe(hook: LlmHook, outcome: ChainOutcome, ms: number): void {
    const labels = `hook="${hook}",outcome="${outcome}"`;
    const { buckets, count, sum } = this.#series.get(labels) ?? EMPTY;
    this.#series.set(labels, {
      buckets: buckets.map((n, i) => (ms <= BUCKETS_MS[i]! ? n + 1 : n)),
      count: count + 1,
      sum: sum + ms,
    });
  }

  render(): string {
    const lines = [...this.#series].flatMap(([labels, { buckets, count, sum }]) => [
      ...buckets.map(
        (n, i) => `${NAME}_bucket{${labels},le="${String(BUCKETS_MS[i])}"} ${String(n)}`,
      ),
      `${NAME}_bucket{${labels},le="+Inf"} ${String(count)}`,
      `${NAME}_sum{${labels}} ${sum.toFixed(3)}`,
      `${NAME}_count{${labels}} ${String(count)}`,
    ]);
    return [
      `# HELP ${NAME} Time to decide one model call at one hook, in milliseconds.`,
      `# TYPE ${NAME} histogram`,
      ...lines,
      '',
    ].join('\n');
  }
}
