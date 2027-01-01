// The trust tier of an agent (ADR-C07 D3, SPEC REG-04). The platform derives it from the adapter:
// there is no column and no input for it.
import type { AgentAdapterCode } from '@provex/platform-contracts';

/** `null`: no tier yet; REG-04 (M2) decides the one of the older adapters. */
const TRUST_TIERS = {
  openhands: null,
  opencode: null,
  'provex-engine': 'first_party',
} as const satisfies Readonly<Record<AgentAdapterCode, string | null>>;

export function trustTierOf<A extends AgentAdapterCode>(adapter: A): (typeof TRUST_TIERS)[A] {
  return TRUST_TIERS[adapter];
}
