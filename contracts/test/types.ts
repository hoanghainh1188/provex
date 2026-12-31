// Compiled by `tsc --noEmit`, never run: proves the generated types are usable.
import {
  ENGINE_API_MAX_BYTES, type Envelope, ParseError, type PollResponse, type RunContract, type RunEvent,
  type StepRequest, parseContract, parseEnvelope, parseEvent, parsePollResponse, parseStartRequest,
} from '@provex/contracts';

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

export function reads(json: string, bytes: Uint8Array): string {
  try {
    const contract: RunContract = parseContract(json);
    const envelope: Envelope = parseEnvelope(bytes);
    const event: RunEvent = parseEvent(json);
    return contract.run_id + envelope.signature + event.event_id;
  } catch (error) {
    if (!(error instanceof ParseError)) throw error;
    const { detail } = error;
    if (detail.kind === 'schema') return `${detail.path} ${detail.keyword}`;
    if (detail.kind === 'size') return `${detail.max_bytes}`;
    // @ts-expect-error only an invariant error has a code
    if (detail.kind === 'json') return detail.code;
    return detail.code;
  }
}

// @ts-expect-error a parsed value has to go through its text, never straight in
export const notText = () => parseContract({ schema_version: 6 });

export function polls(json: string): string {
  const poll: PollResponse = parsePollResponse(json);
  const step: StepRequest | null = poll.step;
  const last: RunEvent | undefined = poll.events.at(-1);
  return `${step?.argv[0]} ${last?.seq} ${ENGINE_API_MAX_BYTES.poll_response}`;
}

// @ts-expect-error a step cannot ask for a network
export type NoNetwork = StepRequest['network'];

export const specOf = (json: string): string => parseStartRequest(json).task.spec.text;
