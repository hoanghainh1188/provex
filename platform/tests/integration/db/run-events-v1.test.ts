// #118 (ADR-C05 D6) on a live PostgreSQL: the events of the engine are stored once each and without
// gaps, and `run_ended` is written once, with the change of the status.
import crypto from 'node:crypto';

import { sql } from 'kysely';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { buildEvidencePack } from '../../../packages/core/src/evidence/build.js';
import { RunEventsRefused } from '../../../packages/core/src/run-events/index.js';
import { abandonRun } from '../../../packages/core/src/workflow/run-lifecycle.js';
import { requestRunKill } from '../../../packages/core/src/kill/kill-run.js';
import { engineEvent, finished, gateStep, json } from '../../run-contract/engine-event-helpers.js';
import { seedEngineRun, type EngineRun } from './engine-run-seed.js';
import { createTestDatabase, describeDb, type TestDatabase } from './helpers.js';
import { MemoryEvidenceStore } from './memory-evidence-store.js';

const now = new Date('2027-01-01T08:10:00.000Z');

describeDb('#118: Run Events v1 on PostgreSQL', () => {
  let t: TestDatabase;

  beforeAll(async () => {
    t = await createTestDatabase();
  }, 60_000);
  afterAll(async () => {
    await t?.drop();
  });

  const reason = (work: Promise<unknown>) =>
    work.then(
      () => 'stored',
      (error: unknown) => (error instanceof RunEventsRefused ? error.reason : error),
    );
  const types = async (r: EngineRun) =>
    (await r.scope.runEventsV1.list(r.runId)).map((e) => `${e.source}:${e.seq}:${e.event_type}`);

  it('keeps the event as sent, also a version with "+"', async () => {
    const r = await seedEngineRun(t, 'running');
    const payload = {
      engine_version: '0.1.0+build.5',
      agent_fingerprint: 'a'.repeat(64),
      max_iterations: 40,
      max_duration_min: 60,
    };
    const event = engineEvent(1, 'engine_started', payload, r);
    await r.scope.runEventsV1.receive(r.runId, [json(event)]);
    expect(await r.scope.runEventsV1.list(r.runId)).toMatchObject([
      {
        event_id: event.event_id,
        correlation_id: r.correlationId,
        source: 'engine',
        seq: 1,
        event_type: 'engine_started',
        occurred_at: new Date(event.occurred_at),
        payload,
      },
    ]);
  });

  it('a resend changes nothing; another event_id at the same seq is refused', async () => {
    const r = await seedEngineRun(t, 'running');
    const events = [gateStep(1, r), gateStep(2, r)].map(json);
    await r.scope.runEventsV1.receive(r.runId, events);
    const before = await r.scope.runEventsV1.list(r.runId);
    expect(await r.scope.runEventsV1.receive(r.runId, events)).toEqual(before);
    expect(await reason(r.scope.runEventsV1.receive(r.runId, [json(gateStep(2, r))]))).toBe(
      'seq_conflict',
    );
    expect(await r.scope.runEventsV1.list(r.runId)).toEqual(before);
  });

  it('two senders at the same time store an event once', async () => {
    const r = await seedEngineRun(t, 'running');
    const events = [json(gateStep(1, r))];
    await Promise.all([1, 2, 3].map(() => r.scope.runEventsV1.receive(r.runId, events)));
    expect(await types(r)).toEqual(['engine:1:gate_step_finished']);
  });

  it('stores nothing of an answer with one wrong event', async () => {
    const r = await seedEngineRun(t, 'running');
    const other = await seedEngineRun(t, 'running');
    const first = json(gateStep(1, r));
    for (const [code, event] of [
      ['seq_gap', gateStep(3, r)],
      ['other_run', gateStep(2, { ...r, runId: other.runId })],
      ['other_tenant', gateStep(2, { ...r, tenantId: other.tenantId })],
      ['other_correlation', gateStep(2, { ...r, correlationId: other.correlationId })],
    ] as const) {
      expect(await reason(r.scope.runEventsV1.receive(r.runId, [first, json(event)]))).toBe(code);
    }
    expect(await types(r)).toEqual([]);
    // The run of another tenant is not there at all.
    await expect(
      r.scope.runEventsV1.receive(other.runId, [json(gateStep(1, other))]),
    ).rejects.toMatchObject({ code: 'invalid_value' });
  });

  it('the database keeps the rules by itself: unique, coded, append-only, one end', async () => {
    const r = await seedEngineRun(t, 'running');
    await r.scope.runEventsV1.receive(r.runId, [json(gateStep(1, r))]);
    const db = t.appAs(r.scope.tenantId);
    const insert = (source: string, seq: number, type: string, payload: unknown) =>
      sql`INSERT INTO run_events_v1 (tenant_id, run_id, event_id, correlation_id, source, seq,
            event_type, occurred_at, payload, event_sha256)
          VALUES (${r.tenantId}, ${r.runId}, ${crypto.randomUUID()}, ${r.correlationId}, ${source},
            ${seq}, ${type}, now(), ${JSON.stringify(payload)}::jsonb, ${'0'.repeat(64)})`.execute(
        db,
      );
    await expect(insert('engine', 1, 'gate_step_finished', {})).rejects.toMatchObject({
      code: '23505',
    });
    await expect(
      insert('engine', 2, 'agent_failed', { reason: 'two words' }),
    ).rejects.toMatchObject({ code: '23514' });
    await expect(insert('engine', 2, 'run_ended', {})).rejects.toMatchObject({ code: '23514' });
    await insert('control', 1, 'run_ended', { status: 'failed' });
    await expect(insert('runner', 1, 'run_ended', {})).rejects.toMatchObject({ code: '23505' });
    await expect(sql`DELETE FROM run_events_v1`.execute(db)).rejects.toThrow();
  });

  it('ends a run with its run_ended, once, and takes no event after it', async () => {
    const r = await seedEngineRun(t, 'running');
    await r.scope.runEventsV1.receive(r.runId, [json(finished(1, r))]);
    const end = () =>
      r.scope.runs.end(r.runId, { from: ['running'], to: 'succeeded', source: 'runner', now });
    const ends = await Promise.all([end(), end()]);
    expect(ends.filter((status) => status !== undefined)).toEqual(['succeeded']);
    expect(await types(r)).toEqual(['engine:1:agent_finished', 'runner:1:run_ended']);
    expect((await r.scope.runEventsV1.list(r.runId)).at(-1)?.payload).toEqual({
      status: 'succeeded',
    });
    expect(await reason(r.scope.runEventsV1.receive(r.runId, [json(gateStep(2, r))]))).toBe(
      'run_over',
    );
    await r.scope.runEventsV1.recordEngineLost(r.runId, now);
    expect(await types(r)).toHaveLength(2);
  });

  it('rolls the status back with run_ended', async () => {
    const r = await seedEngineRun(t, 'running');
    await expect(
      r.scope.transaction(async (tx) => {
        await tx.runs.end(r.runId, { from: ['running'], to: 'failed', source: 'runner', now });
        throw new Error('crash');
      }),
    ).rejects.toThrow('crash');
    expect((await r.scope.runs.getById(r.runId))?.status).toBe('running');
    expect(await types(r)).toEqual([]);
  });

  it('the control plane ends the runs no runner holds', async () => {
    const costController = { endRunKey: () => Promise.resolve() } as never;
    const lost = await seedEngineRun(t, 'running');
    await abandonRun(
      lost.scope,
      { registry: { now: () => now } as never, costController },
      lost.runId,
    );
    expect(await lost.scope.runEventsV1.list(lost.runId)).toMatchObject([
      {
        source: 'control',
        event_type: 'run_ended',
        payload: { status: 'failed', stop_reason: 'runner_lost' },
      },
    ]);

    const queued = await seedEngineRun(t, 'queued');
    await requestRunKill(
      queued.scope,
      { now: () => now },
      { runId: queued.runId, actor: { type: 'system' }, source: 'ops' },
    );
    expect(await queued.scope.runEventsV1.list(queued.runId)).toMatchObject([
      { source: 'control', payload: { status: 'stopped', stop_reason: 'killed' } },
    ]);
  });

  it('a kill wins over the status a runner wanted, and never ends a run a runner just took', async () => {
    const r = await seedEngineRun(t, 'stopping');
    const change = { to: 'cancelled', source: 'control', now } as const;
    expect(await r.scope.runs.end(r.runId, { from: ['queued'], ...change })).toBeUndefined();
    expect(
      await r.scope.runs.end(r.runId, {
        from: ['running'],
        to: 'succeeded',
        source: 'runner',
        now,
      }),
    ).toBe('stopped_killed');
    expect(await r.scope.runEventsV1.list(r.runId)).toMatchObject([
      { payload: { status: 'stopped', stop_reason: 'killed' } },
    ]);
  });

  it('transition() refuses a final status', async () => {
    const r = await seedEngineRun(t, 'running');
    await expect(
      r.scope.runs.transition(r.runId, { from: ['running'], to: 'failed' as never, now }),
    ).rejects.toMatchObject({ code: 'invalid_value' });
  });

  it('the Evidence Pack holds the gate steps and the correlation ID', async () => {
    const r = await seedEngineRun(t, 'running');
    await r.scope.runEventsV1.receive(r.runId, [json(gateStep(1, r)), json(finished(2, r))]);
    await r.scope.runs.end(r.runId, { from: ['running'], to: 'succeeded', source: 'runner', now });
    const store = new MemoryEvidenceStore();
    const { pack } = await buildEvidencePack(r.scope, { type: 'system' }, r.intentCode, {
      store,
      now: () => now,
      maxItemBytes: 1024,
    });
    const file = [...store.objects].find(([key]) => key.endsWith('/manifest.json'))![1];
    expect(pack.version).toBe(1);
    expect((JSON.parse(file.toString()) as { runs: unknown[] }).runs).toMatchObject([
      {
        correlation_id: r.correlationId,
        engine_evidence: { complete: true, gaps: [] },
        engine_events: [
          { type: 'gate_step_finished', payload: { step: 'test', result: 'pass', attempt: 1 } },
          { type: 'agent_finished' },
          { type: 'run_ended' },
        ],
      },
    ]);
  });
});
