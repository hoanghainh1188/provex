// A Run Contract as the database holds it, in any schema the platform issues: 3 to 5 for the
// older agents, 6 for the ProvEx Engine (ADR-C06, ADR-C07 D4). It checks the form only; who signed
// it is the runner's check (`verifyRunContract`).
import { parseContract, ParseError } from '@provex/contracts';
import { validateRunContract } from '@provex/platform-contracts';
import { canonicalJson } from '@provex/config';

import type { AnyRunContract } from './canonical.js';

const ENGINE_SCHEMA_VERSION = 6;

/** The stored contract, or undefined when it is not a valid one of its schema. */
export function parseStoredContract(stored: unknown): AnyRunContract | undefined {
  const version = (stored as { schema_version?: unknown } | null)?.schema_version;
  if (version !== ENGINE_SCHEMA_VERSION) {
    const checked = validateRunContract(stored);
    return checked.ok ? checked.contract : undefined;
  }
  try {
    return parseContract(new Uint8Array(Buffer.from(canonicalJson(stored), 'utf8')));
  } catch (error) {
    if (error instanceof ParseError) return undefined;
    throw error;
  }
}
