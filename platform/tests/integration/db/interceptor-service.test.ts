// #122 (ADR-C08 D2–D5, D7–D9) on a live PostgreSQL: what the Interceptor Service decides for a call
// of a virtual key, from the stored contract, and the events it writes.
import crypto from 'node:crypto';

import type { ProviderType } from '@provex/platform-contracts';
import { type RawBuilder, sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  createDecide,
  type DecideDeps,
  type GatewayCall,
} from '../../../apps/interceptor/src/index.js';
import {
  BUILT_IN_INTERCEPTORS,
  builtInChain,
  type Interceptor,
} from '../../../packages/core/src/interceptors/index.js';
import { parseTenantId } from '../../../packages/core/src/db/tenant-id.js';
import { contract } from '../../run-contract/helpers.js';
import { changeContract, seedEngineRun, type EngineRun } from './engine-run-seed.js';
import { createTestDatabase, describeDb, type TestDatabase } from './helpers.js';

const MODEL = 'anthropic/claude-haiku-4-5-20251001';
const SECOND = 'self/qwen3-coder';
const PROMPT = 'prompt-canary';
const TYPES: ReadonlyMap<string, ProviderType> = new Map<string, ProviderType>([[MODEL, 'api']]);

describeDb('#122: the decisions of the Interceptor Service', () => {
  let t: TestDatabase;
  let lines: string[];
  let run: EngineRun;
  let slug: string;

  beforeAll(async () => {
    t = await createTestDatabase();
    run = await seedEngineRun(t, 'running');
    slug = await slugOf(run.tenantId);
  }, 60_000);
  afterAll(async () => {
    await t?.drop();
  });

  const slugOf = async (tenantId: string) =>
    (await t.app.system.getTenant(parseTenantId(tenantId)))!.slug;

  const call = (over: Partial<GatewayCall> = {}): GatewayCall => ({
    hook: 'pre_llm',
    keyAlias: `run-${run.runId}`,
    teamId: `sdlc-tenant-${slug}`,
    model: MODEL,
    texts: [PROMPT],
    ...over,
  });

  function decide(input: GatewayCall, deps: Partial<DecideDeps> = {}, signal?: AbortSignal) {
    lines = [];
    return createDecide({
      // The service's type of the database comes from the built package, the test's from the sources.
      db: t.app as unknown as DecideDeps['db'],
      providerTypes: () => Promise.resolve(TYPES),
      log: (level, event, fields) => void lines.push(JSON.stringify({ level, event, ...fields })),
      ...deps,
    })(input, { budgetMs: 2_000, ...(signal === undefined ? {} : { signal }) });
  }

  const withContract = (runId: string, change: object, base?: RawBuilder<unknown>) =>
    changeContract(t, runId, change, base);

  const eventsOf = async (r: EngineRun) =>
    (await r.scope.runEventsV1.list(r.runId)).filter((e) => e.source === 'interceptor');

  const NOT_ACTIVE = { outcome: 'deny', reason: 'run_not_active' };
  const MISMATCH = { outcome: 'deny', reason: 'interceptor_chain_mismatch' };

  describe('which run a call belongs to (D2)', () => {
    it('a running run passes for a model of its contract, for the run key and a tool key', async () => {
      for (const hook of ['pre_llm', 'during_llm', 'post_llm'] as const) {
        expect(await decide(call({ hook }))).toEqual({ outcome: 'allow' });
      }
      expect(await decide(call({ keyAlias: `tool-${run.runId}-docs` }))).toEqual({
        outcome: 'allow',
      });
      expect(await eventsOf(run)).toEqual([]);
    });

    it('the run of another tenant is not found, with either identity', async () => {
      const other = await seedEngineRun(t, 'running');
      const otherSlug = await slugOf(other.tenantId);
      expect(await decide(call({ teamId: `sdlc-tenant-${otherSlug}` }))).toEqual(NOT_ACTIVE);
      expect(await decide(call({ keyAlias: `run-${other.runId}` }))).toEqual(NOT_ACTIVE);
    });

    it('each run is checked against its own contract', async () => {
      const other = await seedEngineRun(t, 'running');
      await withContract(other.runId, { allowed_models: [MODEL, SECOND] });
      const otherCall = call({
        keyAlias: `run-${other.runId}`,
        teamId: `sdlc-tenant-${await slugOf(other.tenantId)}`,
      });
      expect(await decide({ ...otherCall, model: SECOND })).toEqual({ outcome: 'allow' });
      const refused = { outcome: 'deny', reason: 'model_not_allowed' };
      expect(await decide(call({ model: SECOND }))).toEqual(refused);
    });

    it('a decision that comes after the deadline of the service stores no event (D9)', async () => {
      const before = await eventsOf(run);
      const late = decide(call({ model: SECOND }), {}, AbortSignal.abort());
      await expect(late).rejects.toThrow();
      expect(await eventsOf(run)).toEqual(before);
    });

    it('no identity, an unknown run or tenant, and a run that ended are refused', async () => {
      const ended = await seedEngineRun(t, 'running');
      await ended.scope.runs.end(ended.runId, {
        from: ['running'],
        to: 'failed',
        source: 'runner',
        now: new Date(),
        stopReason: 'agent_failed',
      });
      for (const over of [
        { keyAlias: null },
        { teamId: null },
        { keyAlias: `run-${crypto.randomUUID()}` },
        { teamId: 'sdlc-tenant-nobody' },
        {
          keyAlias: `run-${ended.runId}`,
          teamId: `sdlc-tenant-${await slugOf(ended.tenantId)}`,
        },
      ]) {
        expect(await decide(call(over)), JSON.stringify(over)).toEqual(NOT_ACTIVE);
      }
      expect(lines.join()).toContain('interceptor.run_not_active');
    });
  });

  describe('the chain of the contract (D4, D7)', () => {
    it.each([
      ['another hash', [{ ...builtInChain()[0]!, sha256: 'f'.repeat(64) }]],
      ['another version', [{ ...builtInChain()[0]!, interceptor_version: '9.9.9' }]],
      ['no built-in', []],
    ])('%s refuses every call of the run', async (_, interceptors) => {
      const r = await seedEngineRun(t, 'running');
      await withContract(r.runId, { interceptors });
      const mine = {
        keyAlias: `run-${r.runId}`,
        teamId: `sdlc-tenant-${await slugOf(r.tenantId)}`,
      };
      for (const hook of ['pre_llm', 'during_llm', 'post_llm'] as const) {
        expect(await decide(call({ ...mine, hook }))).toEqual(MISMATCH);
      }
      expect(lines.join()).toContain('interceptor.chain_mismatch');
      expect(await eventsOf(r)).toEqual([]);
    });
  });

  describe('runs without a contract v6 (D8)', () => {
    it('pass while they run', async () => {
      const r = await seedEngineRun(t, 'running');
      await withContract(
        r.runId,
        contract({ run_id: r.runId, tenant_id: r.tenantId }),
        sql`'{}'::jsonb`,
      );
      const mine = {
        keyAlias: `run-${r.runId}`,
        teamId: `sdlc-tenant-${await slugOf(r.tenantId)}`,
      };
      expect(await decide(call({ ...mine, model: 'any-model' }))).toEqual({ outcome: 'allow' });
      await sql`UPDATE runs SET status = 'stopping' WHERE id = ${r.runId}`.execute(
        t.appAs(r.scope.tenantId),
      );
      expect(await decide(call(mine))).toEqual({ outcome: 'allow' });
    });
  });

  describe('the events (D9)', () => {
    const test = (key: string, run: Interceptor['run']): Interceptor => ({
      entry: {
        interceptor_key: key,
        interceptor_version: '1.0.0',
        sha256: 'a'.repeat(64),
        hook: 'pre_llm',
        order: 10,
        on_failure: 'fail_closed',
        timeout_ms: 100,
      },
      run,
    });

    async function chained(extra: Interceptor) {
      const r = await seedEngineRun(t, 'running');
      await withContract(r.runId, { interceptors: [...builtInChain(), extra.entry] });
      const mine = {
        keyAlias: `run-${r.runId}`,
        teamId: `sdlc-tenant-${await slugOf(r.tenantId)}`,
      };
      return { r, mine, deps: { registry: [...BUILT_IN_INTERCEPTORS, extra] } };
    }

    it('modify, deny and failures are written in order, without content', async () => {
      const mask = test('mask', () => ({ decision: 'modify', texts: ['changed-canary'] }));
      const { r, mine, deps } = await chained(mask);
      expect(await decide(call(mine), deps)).toEqual({
        outcome: 'modify',
        texts: ['changed-canary'],
      });
      expect(await decide(call({ ...mine, model: 'not-allowed' }), deps)).toEqual({
        outcome: 'deny',
        reason: 'model_not_allowed',
      });
      const rows = await eventsOf(r);
      expect(rows.map((e) => [e.seq, e.event_type, e.payload])).toEqual([
        [1, 'interceptor_decided', expect.objectContaining({ decision: 'modify' })],
        [
          2,
          'interceptor_decided',
          expect.objectContaining({
            interceptor_key: 'residency-guard',
            decision: 'deny',
            reason: 'model_not_allowed',
          }),
        ],
      ]);
      expect(JSON.stringify([rows, lines])).not.toMatch(/canary|not-allowed/);
    });

    it('a failure is written and blocks', async () => {
      const broken = test('broken', () => {
        throw new Error(PROMPT);
      });
      const { r, mine, deps } = await chained(broken);
      expect(await decide(call(mine), deps)).toEqual({
        outcome: 'deny',
        reason: 'interceptor_failed',
      });
      expect((await eventsOf(r)).map((e) => e.payload)).toEqual([
        {
          interceptor_key: 'broken',
          hook: 'pre_llm',
          reason: 'error',
          on_failure: 'fail_closed',
        },
      ]);
    });

    it('calls at the same time each get their own seq', async () => {
      const mask = test('mask', () => ({ decision: 'modify', texts: ['x'] }));
      const { r, mine, deps } = await chained(mask);
      await Promise.all(Array.from({ length: 8 }, () => decide(call(mine), deps)));
      expect((await eventsOf(r)).map((e) => e.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    });

    it('a run that ends while the chain runs is refused, and nothing follows its end', async () => {
      let end: () => Promise<unknown> = () => Promise.resolve();
      const mask = test('mask', async () => {
        await end();
        return { decision: 'modify', texts: ['x'] };
      });
      const entry = { ...mask.entry, timeout_ms: 1_000 };
      const { r, mine, deps } = await chained({ ...mask, entry });
      end = () =>
        r.scope.runs.end(r.runId, {
          from: ['running'],
          to: 'failed',
          source: 'runner',
          now: new Date(),
          stopReason: 'agent_failed',
        });
      expect(await decide(call(mine), deps)).toEqual(NOT_ACTIVE);
      expect(await eventsOf(r)).toEqual([]);
    });
  });
});
