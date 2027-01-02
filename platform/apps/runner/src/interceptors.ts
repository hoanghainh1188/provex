// Which interceptor chains the gateway applies (#120, ADR-C05 D9, ADR-C06 D4, ADR-C08 D4): a contract with any
// other chain is refused (`interceptor_not_enforceable`).
import { sameEntry, type ChainEntry } from '@provex/core';

export type AppliedInterceptor = ChainEntry;

/** True when every interceptor of `chain` is applied exactly as the contract says. */
export function chainApplied(
  applied: readonly AppliedInterceptor[],
  chain: readonly AppliedInterceptor[],
): boolean {
  return chain.every((wanted) => applied.some((one) => sameEntry(one, wanted)));
}
