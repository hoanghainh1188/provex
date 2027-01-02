// Run Events v1 of ProvEx Engine runs (issue #118, design/ADR-C05 D6): which events of the engine
// are accepted, and whether the evidence of a run is complete. Pure: no database and no clock.
import { createHash } from 'node:crypto';

import { canonicalJson } from '@provex/config';
import { ParseError, parseEvent, type RunEvent } from '@provex/contracts';
import type { RunStatus } from '@provex/platform-contracts';

/** More than any real run has: a gate run is 11 events. */
export const MAX_ENGINE_EVENTS = 10_000;

/** Events after which the engine sends nothing more (ADR-C05 D6). */
const LAST_ENGINE_EVENTS: readonly string[] = [
  'contract_rejected',
  'agent_finished',
  'agent_stopped',
  'agent_failed',
];

export function isLastEngineEvent(type: string): boolean {
  return LAST_ENGINE_EVENTS.includes(type);
}

export type RunEventRefusal =
  | 'invalid_event'
  | 'source_not_allowed'
  | 'other_run'
  | 'other_tenant'
  | 'other_correlation'
  | 'run_over'
  | 'seq_conflict'
  | 'event_id_reused'
  | 'seq_gap'
  | 'after_last_event'
  | 'too_many_events';

/** Events the platform did not take. Codes and a count only, so it is safe to log. */
export class RunEventsRefused extends Error {
  override readonly name = 'RunEventsRefused';

  constructor(
    readonly reason: RunEventRefusal,
    /** How many events are not stored because of it; undefined: the answer could not be read. */
    readonly events?: number,
  ) {
    super(`run events refused: ${reason}`);
  }
}

/** The run the events must belong to, from its stored contract. */
export interface ExpectedRun {
  readonly runId: string;
  readonly tenantId: string;
  readonly correlationId: string;
}

/** What the checks need of a stored event. */
export interface StoredEvent {
  readonly source: RunEvent['source'];
  readonly seq: number;
  readonly event_id: string;
  readonly event_type: string;
  readonly event_sha256: string;
}

export interface AcceptedEvent extends StoredEvent {
  readonly event: RunEvent;
}

/** The form an event is stored and compared in. */
export function acceptedEvent(event: RunEvent): AcceptedEvent {
  return {
    source: event.source,
    seq: event.seq,
    event_id: event.event_id,
    event_type: event.type,
    event_sha256: createHash('sha256').update(canonicalJson(event), 'utf8').digest('hex'),
    event,
  };
}

/** The schema checks the form of a time only: 30 February has it, and the database refuses it. */
function exists(time: string): boolean {
  const date = new Date(time);
  return !Number.isNaN(date.getTime()) && date.toISOString() === time;
}

function parsed(document: string): RunEvent | undefined {
  try {
    const event = parseEvent(document);
    return exists(event.occurred_at) ? event : undefined;
  } catch (error) {
    if (error instanceof ParseError) return undefined;
    throw error;
  }
}

function identityRefusal(event: RunEvent, run: ExpectedRun): RunEventRefusal | undefined {
  // The schema already says which types the source `engine` may send.
  if (event.source !== 'engine') return 'source_not_allowed';
  if (event.run_id !== run.runId) return 'other_run';
  if (event.tenant_id !== run.tenantId) return 'other_tenant';
  if (event.correlation_id !== run.correlationId) return 'other_correlation';
  return undefined;
}

/**
 * Checks events the engine sent, in order, against the events stored for the run (`seq` ascending
 * per source). Returns the new ones; a resend of a stored event is left out. Throws
 * `RunEventsRefused` for the first event that may not be stored: then none of them may.
 */
export function acceptEngineEvents(
  documents: readonly string[],
  run: ExpectedRun,
  stored: readonly StoredEvent[],
): AcceptedEvent[] {
  const bySeq = new Map(stored.filter((e) => e.source === 'engine').map((e) => [e.seq, e]));
  const eventIds = new Set(stored.map((e) => e.event_id));
  const accepted: AcceptedEvent[] = [];
  let resent = 0;
  const refuse = (reason: RunEventRefusal) =>
    new RunEventsRefused(reason, documents.length - resent);

  for (const document of documents) {
    const event = parsed(document);
    if (event === undefined) throw refuse('invalid_event');
    const wrong = identityRefusal(event, run);
    if (wrong !== undefined) throw refuse(wrong);

    const next = acceptedEvent(event);
    const known = bySeq.get(event.seq);
    if (known !== undefined) {
      if (known.event_sha256 !== next.event_sha256) throw refuse('seq_conflict');
      resent += 1;
      continue;
    }
    if (eventIds.has(event.event_id)) throw refuse('event_id_reused');
    const previous = bySeq.size;
    if (event.seq !== previous + 1) throw refuse('seq_gap');
    const last = bySeq.get(previous);
    if (last !== undefined && isLastEngineEvent(last.event_type)) throw refuse('after_last_event');
    if (previous >= MAX_ENGINE_EVENTS) throw refuse('too_many_events');

    bySeq.set(event.seq, next);
    eventIds.add(event.event_id);
    accepted.push(next);
  }
  return accepted;
}

export type EvidenceGap =
  | 'seq_missing'
  | 'engine_events_missing'
  | 'engine_not_ended'
  | 'run_not_ended'
  | 'engine_events_refused';

/**
 * Why the events of a run are not its complete evidence; empty when they are. `refused`: the
 * platform refused events of the engine (`engine_events_refused`), so some are not stored.
 */
export function evidenceGaps(
  events: readonly Pick<StoredEvent, 'source' | 'seq' | 'event_type'>[],
  refused: boolean,
): EvidenceGap[] {
  const gaps: EvidenceGap[] = [];
  const sources = new Set(events.map((e) => e.source));
  const hasHole = [...sources].some((source) => {
    const seqs = events.filter((e) => e.source === source).map((e) => e.seq);
    // `seq` is unique per source, so the highest equals the count only without a hole.
    return seqs.reduce((a, b) => Math.max(a, b), 0) !== seqs.length;
  });
  if (hasHole) gaps.push('seq_missing');
  const engine = events.filter((e) => e.source === 'engine');
  if (engine.length === 0) gaps.push('engine_events_missing');
  else {
    const last = engine.reduce((a, b) => (b.seq > a.seq ? b : a));
    if (!isLastEngineEvent(last.event_type)) gaps.push('engine_not_ended');
  }
  if (!events.some((e) => e.event_type === 'run_ended')) gaps.push('run_not_ended');
  if (refused) gaps.push('engine_events_refused');
  return gaps;
}

/** The stop reason of a run whose engine refused the contract. */
export const ENGINE_CONTRACT_REJECTED = 'contract_rejected';

/** The `status` of `run_ended` for a run in a final status (ADR-C05 D6). */
export function runEndStatus(
  status: RunStatus,
  stopReason: string | null,
): 'succeeded' | 'failed' | 'stopped' | 'refused' {
  if (status === 'succeeded' || status === 'succeeded_proposal_only') return 'succeeded';
  if (status === 'cancelled') return 'refused';
  if (status === 'failed') {
    return stopReason === ENGINE_CONTRACT_REJECTED ? 'refused' : 'failed';
  }
  return 'stopped';
}
