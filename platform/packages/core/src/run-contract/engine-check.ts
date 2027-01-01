// Whether a run of the ProvEx Engine can get a Run Contract v6 at all (ADR-C07 D4). Schema 6 takes
// less than the configuration, the gateway and the register allow: no `@` or `+` in a model name, a
// validity of a day at most. G4 asks before it decides, so such a run waits with its cause; the
// issuing function would only throw, and the workflow would try again without an end.
import { buildEngineRunContract, type EngineContractFacts } from './engine-contract.js';
import { RunContractError } from './errors.js';

/** What G4 does not know: the run and the worker make these values, always in the right form. */
const MADE_LATER = {
  runId: '00000000-0000-4000-8000-000000000000',
  correlationId: '00000000-0000-4000-8000-000000000000',
  configHash: '0'.repeat(64),
  egressAllowlist: ['litellm:4000'],
} as const;

/** The field or invariant schema 6 refuses for these facts, or null when a contract can be built. */
export function engineContractRefusal(
  facts: Omit<EngineContractFacts, keyof typeof MADE_LATER | 'memory'>,
): string | null {
  try {
    buildEngineRunContract({ ...facts, ...MADE_LATER });
    return null;
  } catch (error) {
    if (error instanceof RunContractError && error.code === 'invalid_input') {
      return error.field ?? '(contract)';
    }
    throw error;
  }
}
