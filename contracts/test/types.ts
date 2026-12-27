// Compiled by `tsc --noEmit`, never run: proves the generated types are usable.
import type { Envelope, RunContract, RunEvent } from '@provex/contracts';

export function narrows(event: RunEvent): number {
  if (event.type === 'model_called') {
    // @ts-expect-error a model_called payload has no status
    void event.payload.status;
    return event.payload.input_tokens;
  }
  return event.seq;
}

export const version = (envelope: Envelope): 6 => envelope.contract.schema_version;

// @ts-expect-error money is a decimal string, never a number
export const money: RunContract['max_budget_usd'] = 2.5;

// @ts-expect-error schema 5 had autonomy_level
export type Removed = RunContract['autonomy_level'];

// @ts-expect-error not an event type
export const unknownType: RunEvent['type'] = 'shell_output';
