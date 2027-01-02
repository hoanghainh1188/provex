// #121 (design/ADR-C09) on a live PostgreSQL, with a fake model gateway whose spend log the test
// writes: the cost of a ProvEx Engine run is counted once, from LiteLLM only, and compared once with
// the engine's own total. The real LiteLLM: tests/integration/interceptor/gateway-live.test.ts.
import type { ModelGateway, SpendRecord } from '@provex/platform-contracts';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { CostSyncLoop } from '../../../apps/worker/src/cost-sync-loop.js';
import { buildCostReport, CostController } from '../../../packages/core/src/cost/index.js';
import { currentPackHashes } from '../../../packages/core/src/evidence/index.js';
import { engineEvent, finished, json } from '../../run-contract/engine-event-helpers.js';
import { ENGINE_MODEL, seedEngineRun, type EngineRun } from './engine-run-seed.js';
import { createTestDatabase, describeDb, type TestDatabase } from './helpers.js';

const MIN = 60_000;
const CHECKED = 'engine_cost_checked';

describeDb('#121: the cost of a ProvEx Engine run', () => {
  let t: TestDatabase;
  let refs = 0;
  let now = new Date();

  beforeAll(async () => {
    t = await createTestDatabase();
  }, 60_000);
  afterAll(() => t?.drop());

  function world() {
    const spend: SpendRecord[] = [];
    const gateway = {
      listModels: () => Promise.resolve([{ model: ENGINE_MODEL, providerType: 'api' }]),
      listSpend: ({ from, to }: { from: Date; to: Date }) =>
        Promise.resolve({
          records: spend.filter((r) => r.occurredAt >= from && r.occurredAt < to),
          unreadable: 0,
        }),
    } as unknown as ModelGateway;
    const controller = new CostController({ gateway, db: t.app, now: () => now });
    const logs: { level: string; event: string; fields: Record<string, unknown> }[] = [];
    const loop = new CostSyncLoop({
      sync: (range) => controller.syncSpend(range),
      checkEngineCosts: (window) => controller.checkEngineCosts(window),
      earliestStartOfRunsEndedSince: (since) => t.app.system.earliestStartOfRunsEndedSince(since),
      withLock: (fn) => t.app.system.withSpendSyncLock(fn),
      now: () => now,
      logger: {
        log: (level, event, fields) => logs.push({ level, event, fields: { ...fields } }),
      },
      settings: {
        intervalMs: 5 * MIN,
        lookbackMs: 120 * MIN,
        catchUpMs: 1440 * MIN,
        settleMs: 30 * MIN,
      },
    });
    return { spend, loop, logs };
  }

  const call = (run: EngineRun, costUsd: string, over: Partial<SpendRecord> = {}): SpendRecord => ({
    sourceRef: `msg-121-${String(++refs)}`,
    model: ENGINE_MODEL,
    status: 'success',
    inputTokens: 1000,
    outputTokens: 100,
    cachedInputTokens: 0,
    costUsd,
    occurredAt: new Date(now.getTime() - MIN),
    labels: {
      tenant: run.slug,
      project: 'shop',
      intent_id: run.intentCode,
      run_id: run.runId,
      gate: 'G4',
      agent: 'provex-engine',
      data_class: 'internal',
    },
    ...over,
  });
  const stopped = (run: EngineRun, cost: object = {}) =>
    engineEvent(1, 'agent_stopped', { reason: 'budget', method: 'graceful', ...cost }, run);

  async function end(run: EngineRun, to: 'succeeded' | 'failed' | 'stopped_budget'): Promise<void> {
    await run.scope.runs.end(run.runId, {
      from: ['running'],
      to,
      source: 'runner',
      now,
      finishedAt: now,
    });
  }
  const pass = async (loop: CostSyncLoop, minutes: number) => {
    now = new Date(now.getTime() + minutes * MIN);
    expect(await loop.tick()).toMatchObject({ outcome: 'synced' });
  };
  const checks = async (run: EngineRun) =>
    (await run.scope.runEvents.list(run.runId))
      .filter((e) => e.event_type === CHECKED)
      .map((e) => e.payload);
  const warnings = (logs: { event: string; fields: Record<string, unknown> }[]) =>
    logs.filter((l) => l.event === 'worker.engine_cost_mismatch');

  it('counts LiteLLM only, compares once after the settle window, and never again', async () => {
    const w = world();
    const run = await seedEngineRun(t, 'running');
    w.spend.push(call(run, '0.006'), call(run, '0.004'));
    await run.scope.runEventsV1.receive(run.runId, [json(finished(1, run))]);
    await end(run, 'succeeded');
    await pass(w.loop, 5);
    expect(await run.scope.costRecords.totalForRun(run.runId)).toBe('0.010000');
    expect(await checks(run), 'its last calls may still come').toEqual([]);
    await pass(w.loop, 26);
    const within = { result: 'within', gateway_cost_usd: '0.01', engine_cost_usd: '0.01' };
    expect(await checks(run)).toEqual([within]);
    await pass(w.loop, 5);
    expect(await checks(run)).toEqual([within]);
    // The engine's 0.01 is nowhere in the cost records.
    expect(await run.scope.costRecords.totalForRun(run.runId)).toBe('0.010000');
    expect(warnings(w.logs)).toEqual([]);
  });

  it('a retried call: the failed attempt costs nothing, the answer is counted once', async () => {
    const w = world();
    const run = await seedEngineRun(t, 'running');
    w.spend.push(
      call(run, '0', { status: 'failure', inputTokens: 8, outputTokens: 0 }),
      call(run, '0.01'),
    );
    await run.scope.runEventsV1.receive(run.runId, [json(finished(1, run))]);
    await end(run, 'succeeded');
    await pass(w.loop, 5);
    await pass(w.loop, 26);
    expect(await run.scope.costRecords.totalForRun(run.runId)).toBe('0.010000');
    expect(await checks(run)).toMatchObject([{ result: 'within' }]);
  });

  it('a call the engine got no answer to is counted, also when LiteLLM writes it after the end', async () => {
    const w = world();
    const run = await seedEngineRun(t, 'running');
    w.spend.push(call(run, '1.5'));
    await run.scope.runEventsV1.receive(run.runId, [json(stopped(run, { cost_usd: '1.5' }))]);
    await end(run, 'stopped_budget');
    await pass(w.loop, 5);
    w.spend.push(call(run, '0.2'));
    await pass(w.loop, 5);
    await pass(w.loop, 21);
    expect(await run.scope.costRecords.totalForRun(run.runId)).toBe('1.700000');
    expect(await checks(run)).toEqual([
      { result: 'above', gateway_cost_usd: '1.7', engine_cost_usd: '1.5' },
    ]);
    expect(warnings(w.logs)).toEqual([
      {
        level: 'warn',
        event: 'worker.engine_cost_mismatch',
        fields: { run_id: run.runId, gateway_cost_usd: '1.7', engine_cost_usd: '1.5' },
      },
    ]);
  });

  it('a run that was cut off and went on: each call once, against the total of both parts', async () => {
    const w = world();
    const run = await seedEngineRun(t, 'running');
    const before = call(run, '0.006');
    w.spend.push(before);
    await pass(w.loop, 5);
    // A pass during the break and one after read the first part again.
    await pass(w.loop, 5);
    w.spend.push(call(run, '0.004'));
    await run.scope.runEventsV1.receive(run.runId, [json(finished(1, run))]);
    await end(run, 'succeeded');
    await pass(w.loop, 31);
    expect(await run.scope.costRecords.totalForRun(run.runId)).toBe('0.010000');
    expect(await run.scope.costRecords.listForRun(run.runId)).toHaveLength(2);
    expect(await checks(run)).toMatchObject([{ result: 'within' }]);
  });

  it('an engine that left no total is recorded as such, without a warning', async () => {
    const w = world();
    const lost = await seedEngineRun(t, 'running');
    const unseen = await seedEngineRun(t, 'running');
    w.spend.push(call(lost, '0.3'));
    await lost.scope.runEventsV1.recordEngineLost(lost.runId, now);
    await unseen.scope.runEventsV1.receive(unseen.runId, [json(stopped(unseen))]);
    await end(lost, 'failed');
    await end(unseen, 'stopped_budget');
    await pass(w.loop, 31);
    expect(await checks(lost)).toEqual([{ result: 'no_engine_total', gateway_cost_usd: '0.3' }]);
    expect(await checks(unseen)).toEqual([{ result: 'no_engine_total', gateway_cost_usd: '0' }]);
    expect(warnings(w.logs)).toEqual([]);
  });

  it('a run that cannot be checked holds up no other, and is tried again', async () => {
    const w = world();
    const runs = [await seedEngineRun(t, 'running'), await seedEngineRun(t, 'running')];
    for (const run of runs) {
      await run.scope.runEventsV1.receive(run.runId, [json(stopped(run, { cost_usd: '1' }))]);
      await end(run, 'stopped_budget');
    }
    // The tenants are read in the order of their IDs: the broken one comes first.
    const [bad, good] = runs.sort((a, b) => (a.tenantId < b.tenantId ? -1 : 1)) as [
      EngineRun,
      EngineRun,
    ];
    await sql
      .raw(
        `CREATE FUNCTION p121_refuse() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
           IF NEW.run_id = '${bad.runId}' THEN RAISE EXCEPTION 'refused'; END IF;
           RETURN NEW; END $$`,
      )
      .execute(t.owner);
    await sql`CREATE TRIGGER p121 BEFORE INSERT ON run_events
      FOR EACH ROW EXECUTE FUNCTION p121_refuse()`.execute(t.owner);
    try {
      await pass(w.loop, 31);
    } finally {
      await sql`DROP TRIGGER p121 ON run_events`.execute(t.owner);
      await sql`DROP FUNCTION p121_refuse()`.execute(t.owner);
    }
    expect(await checks(bad)).toEqual([]);
    expect(await checks(good)).toMatchObject([{ result: 'above' }]);
    await pass(w.loop, 5);
    expect(await checks(bad)).toMatchObject([{ result: 'above' }]);
    expect(warnings(w.logs).map((l) => l.fields.run_id)).toEqual([good.runId, bad.runId]);
    expect(w.logs.filter((l) => l.event === 'worker.engine_cost_check_failed')).toMatchObject([
      { level: 'error', fields: { run_id: bad.runId } },
    ]);
  });

  it('after a long outage, a run whose first calls no pass can read is not judged', async () => {
    const w = world();
    const run = await seedEngineRun(t, 'running');
    // It started 26 hours ago and ended 23 hours ago; the worker reads back 24 hours only.
    const ago = (hours: number) => new Date(now.getTime() - hours * 60 * MIN);
    await sql`UPDATE runs SET created_at = ${ago(26)} WHERE id = ${run.runId}`.execute(t.owner);
    w.spend.push(
      call(run, '1', { occurredAt: ago(25) }),
      call(run, '0.5', { occurredAt: ago(23.5) }),
    );
    await run.scope.runEventsV1.receive(run.runId, [json(stopped(run, { cost_usd: '1.5' }))]);
    await run.scope.runs.end(run.runId, {
      from: ['running'],
      to: 'stopped_budget',
      source: 'runner',
      now,
      finishedAt: ago(23),
    });
    await pass(w.loop, 5);
    expect(await run.scope.costRecords.totalForRun(run.runId)).toBe('0.500000');
    expect(await checks(run)).toEqual([]);
    expect(warnings(w.logs)).toEqual([]);
  });

  it('a run in progress is left alone', async () => {
    const w = world();
    const run = await seedEngineRun(t, 'running');
    await pass(w.loop, 60);
    expect(await checks(run)).toEqual([]);
  });

  it('the check does not change the Evidence Pack, so no approval of G8 is lost', async () => {
    const w = world();
    const run = await seedEngineRun(t, 'running');
    await run.scope.runEventsV1.receive(run.runId, [json(finished(1, run))]);
    await end(run, 'succeeded');
    const pack = async () =>
      currentPackHashes(run.scope, (await run.scope.intents.getById(run.intentId))!);
    const before = await pack();
    await pass(w.loop, 31);
    expect(await checks(run)).toHaveLength(1);
    expect(await pack()).toEqual(before);
  });

  describe('the cost report', () => {
    it.each(['tenant', 'project', 'intent'] as const)('of the %s has the run', async (level) => {
      const w = world();
      const run = await seedEngineRun(t, 'running');
      w.spend.push(call(run, '0.123456'), call(run, '0.000001'));
      await pass(w.loop, 5);
      await run.scope.tenantRoles.grant({ user_id: run.personA, role: 'tenant_admin' });
      const report = await buildCostReport(
        run.scope,
        { userId: run.personA },
        {
          ...(level === 'project' ? { projectSlug: 'shop' } : {}),
          ...(level === 'intent' ? { intentCode: run.intentCode } : {}),
        },
        now,
      );
      expect(report.totals).toMatchObject({ calls: 2, costUsd: '0.123457' });
    });
  });
});
