// Which interceptor chains the gateway applies (#120, ADR-C05 D9, ADR-C06 D4). The gateway applies none
// before #122, so a runner refuses every contract with a chain (`interceptor_not_enforceable`).
import type { EngineRunContract } from '@provex/core';

export type AppliedInterceptor = EngineRunContract['interceptors'][number];

const FIELDS = [
  'interceptor_key',
  'interceptor_version',
  'sha256',
  'hook',
  'order',
  'on_failure',
  'timeout_ms',
] as const satisfies readonly (keyof AppliedInterceptor)[];

/** True when every interceptor of `chain` is applied exactly as the contract says. */
export function chainApplied(
  applied: readonly AppliedInterceptor[],
  chain: readonly AppliedInterceptor[],
): boolean {
  return chain.every((wanted) =>
    applied.some((one) => FIELDS.every((field) => one[field] === wanted[field])),
  );
}
