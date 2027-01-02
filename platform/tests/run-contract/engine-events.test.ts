// #118 (ADR-C05 D6): which events of the engine become evidence, and when the evidence of a run is
// complete.
import crypto from 'node:crypto';

import { describe, expect, it } from 'vitest';

import {
  acceptEngineEvents,
  evidenceGaps,
  MAX_ENGINE_EVENTS,
  RunEventsRefused,
  runEndStatus,
  type StoredEvent,
} from '../../packages/core/src/run-events/index.js';
import { ENGINE_RUN, engineEvent, gateStep, json } from './engine-event-helpers.js';

const accept = (documents: readonly string[], stored: readonly StoredEvent[] = []) =>
  acceptEngineEvents(documents, ENGINE_RUN, stored);

function refusal(documents: readonly string[], stored: readonly StoredEvent[] = []) {
  try {
    accept(documents, stored);
  } catch (error) {
    if (error instanceof RunEventsRefused) return [error.reason, error.events];
    throw error;
  }
  return 'accepted';
}

const first = gateStep(1);
const second = gateStep(2);

describe('#118: events of the engine', () => {
  it('accepts the next events, and a resend of a stored one changes nothing', () => {
    const stored = accept([json(first), json(second)]);
    expect(stored.map((e) => [e.seq, e.event_id])).toEqual([
      [1, first.event_id],
      [2, second.event_id],
    ]);
    expect(accept([json(first), json(second)], stored)).toEqual([]);
    expect(accept([json(second), json(gateStep(3))], stored).map((e) => e.seq)).toEqual([3]);
  });

  it.each([
    ['invalid_event', '{'],
    ['invalid_event', json({ ...first, event_schema: 2 })],
    ['invalid_event', json({ ...first, payload: { ...first.payload, log: 'free text' } })],
    [
      'source_not_allowed',
      json({ ...engineEvent(1, 'agent_failed', { reason: 'x' }), source: 'runner' }),
    ],
    [
      'source_not_allowed',
      json({ ...engineEvent(1, 'run_ended', { status: 'succeeded' }), source: 'control' }),
    ],
    ['other_run', json({ ...first, run_id: crypto.randomUUID() })],
    ['other_tenant', json({ ...first, tenant_id: crypto.randomUUID() })],
    ['other_correlation', json({ ...first, correlation_id: crypto.randomUUID() })],
    ['seq_gap', json(second)],
  ])('refuses with %s', (reason, document) => {
    expect(refusal([document])).toEqual([reason, 1]);
  });

  it('refuses another event at a stored seq, and the same event_id with another content', () => {
    const stored = accept([json(first)]);
    expect(refusal([json(gateStep(1))], stored)).toEqual(['seq_conflict', 1]);
    const changed = { ...first, payload: { ...first.payload, result: 'fail' } };
    expect(refusal([json(changed)], stored)).toEqual(['seq_conflict', 1]);
    expect(refusal([json({ ...second, event_id: first.event_id })], stored)).toEqual([
      'event_id_reused',
      1,
    ]);
  });

  it('takes all events of one answer or none, and counts only the new ones', () => {
    const stored = accept([json(first)]);
    expect(refusal([json(first), json(second), json(gateStep(4))], stored)).toEqual(['seq_gap', 2]);
  });

  it.each([
    ['contract_rejected', { reason: 'expired' }],
    ['agent_failed', { reason: 'gate_failed' }],
    ['agent_stopped', { reason: 'kill', method: 'graceful' }],
  ])('takes nothing after %s', (type, payload) => {
    expect(refusal([json(engineEvent(1, type, payload)), json(second)])).toEqual([
      'after_last_event',
      2,
    ]);
  });

  it('caps the events of a run', () => {
    const stored = Array.from({ length: MAX_ENGINE_EVENTS }, (_, i) => ({
      source: 'engine' as const,
      seq: i + 1,
      event_id: crypto.randomUUID(),
      event_type: 'gate_step_finished',
      event_sha256: '0'.repeat(64),
    }));
    expect(refusal([json(gateStep(MAX_ENGINE_EVENTS + 1))], stored)).toEqual([
      'too_many_events',
      1,
    ]);
  });
});

const row = (source: StoredEvent['source'], seq: number, event_type: string): StoredEvent => ({
  source,
  seq,
  event_type,
  event_id: crypto.randomUUID(),
  event_sha256: '0'.repeat(64),
});

describe('#118: complete evidence', () => {
  const whole = [
    row('engine', 1, 'contract_accepted'),
    row('engine', 2, 'agent_finished'),
    row('runner', 1, 'run_ended'),
  ];

  it('is complete with every seq, the last event of the engine and run_ended', () => {
    expect(evidenceGaps(whole, false)).toEqual([]);
  });

  it.each([
    ['seq_missing', [whole[1]!, whole[2]!]],
    ['seq_missing', [whole[0]!, whole[1]!, row('runner', 2, 'run_ended')]],
    ['engine_not_ended', [whole[0]!, whole[2]!]],
    ['engine_events_missing', [whole[2]!]],
    ['run_not_ended', [whole[0]!, whole[1]!]],
  ])('reports %s', (code, rows) => {
    expect(evidenceGaps(rows, false)).toEqual([code]);
  });
});

it.each([
  ['succeeded', null, 'succeeded'],
  ['succeeded_proposal_only', null, 'succeeded'],
  ['stopped_killed', 'killed', 'stopped'],
  ['stopped_budget', null, 'stopped'],
  ['cancelled', 'contract_expired', 'refused'],
  ['failed', 'contract_rejected', 'refused'],
  ['failed', 'engine_lost', 'failed'],
] as const)('#118: a run that is %s (%s) ended %s', (status, reason, expected) => {
  expect(runEndStatus(status, reason)).toBe(expected);
});

describe('a time that does not exist', () => {
  it.each(['2027-13-45T99:99:99.999Z', '2027-02-30T08:00:00.000Z'])('refuses %s', (occurred_at) => {
    const run = ENGINE_RUN;
    const event = { ...gateStep(1), occurred_at };
    expect(() => acceptEngineEvents([json(event)], run, [])).toThrow('invalid_event');
  });
});
