// #122 (design/ADR-C08 D1–D9): a real LiteLLM asks the Interceptor Service, which decides from a live
// PostgreSQL. Needs Docker. Run with: pnpm test:interceptor
import crypto from 'node:crypto';

import { LiteLLMGateway } from '@provex/adapter-model-litellm';
import type { ProviderType } from '@provex/platform-contracts';
import { Redacted } from '@provex/secrets';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import {
  ChainHistogram,
  createDecide,
  createInterceptorServer,
  type DecideDeps,
} from '../../../apps/interceptor/src/index.js';
import {
  BUILT_IN_INTERCEPTORS,
  builtInChain,
  type Interceptor,
} from '../../../packages/core/src/interceptors/index.js';
import { CostController } from '../../../packages/core/src/cost/index.js';
import { parseTenantId } from '../../../packages/core/src/db/tenant-id.js';
import { changeContract, seedEngineRun, type EngineRun } from '../db/engine-run-seed.js';
import { createTestDatabase, type TestDatabase } from '../db/helpers.js';
import { ANSWER, MASKED, startRig, type Fault, type Rig } from './gateway';

const enabled = process.env.SDLC_INTERCEPTOR_TEST === '1';
const MODEL = 'anthropic/claude-haiku-4-5-20251001';
const SECOND = 'second-model';
const EMBEDDING = 'embedding-model';
const PROMPT = 'prompt-canary';
/** SPEC: what the interceptors may add to a call, p95. */
const BUDGET_MS = 300;

const interceptor = (
  key: string,
  hook: Interceptor['entry']['hook'],
  run: Interceptor['run'],
): Interceptor => ({
  entry: {
    interceptor_key: key,
    interceptor_version: '1.0.0',
    sha256: crypto.createHash('sha256').update(key).digest('hex'),
    hook,
    order: 10,
    on_failure: 'fail_closed',
    timeout_ms: 200,
  },
  run,
});
const mask: Interceptor['run'] = ({ texts }) => ({
  decision: 'modify',
  texts: texts.map(() => MASKED),
});
const EXTRA = {
  maskIn: interceptor('mask-in', 'pre_llm', mask),
  maskOut: interceptor('mask-out', 'post_llm', mask),
  denyDuring: interceptor('deny-during', 'during_llm', () => ({
    decision: 'deny',
    reason: 'test_during',
  })),
  denyOut: interceptor('deny-out', 'post_llm', () => ({ decision: 'deny', reason: 'test_out' })),
} as const;

interface Answer {
  readonly status: number;
  readonly text: string;
}

describe.skipIf(!enabled)('#122: LiteLLM and the Interceptor Service (live)', () => {
  let t: TestDatabase;
  let rig: Rig;
  let gateway: LiteLLMGateway;
  const lines: string[] = [];

  beforeAll(async () => {
    t = await createTestDatabase();
    const serviceKey = crypto.randomBytes(32).toString('hex');
    const types = new Map<string, ProviderType>(
      [MODEL, SECOND, EMBEDDING].map((model) => [model, 'api']),
    );
    const log = (level: string, event: string, fields?: object) =>
      void lines.push(JSON.stringify({ level, event, ...fields }));
    const service = createInterceptorServer({
      decide: createDecide({
        db: t.app as unknown as DecideDeps['db'],
        providerTypes: () => Promise.resolve(types),
        registry: [...BUILT_IN_INTERCEPTORS, ...Object.values(EXTRA)],
        log,
      }),
      ready: () => Promise.resolve(true),
      serviceKey: new Redacted(serviceKey),
      histogram: new ChainHistogram(),
      log,
    });
    rig = await startRig({
      chatModels: [MODEL, SECOND],
      embeddingModel: EMBEDDING,
      serviceKey,
      service,
    });
    gateway = new LiteLLMGateway({ baseUrl: rig.url, masterKey: new Redacted(rig.masterKey) });
  }, 240_000);

  afterAll(async () => {
    await rig?.stop();
    await t?.drop();
  }, 60_000);

  afterEach(() => rig.setFault({ fault: 'none' }));

  /** A running run with its virtual key. The key may call more models than the contract allows. */
  async function start(
    change: object = {},
    limits: { messagesOnly?: true } = {},
  ): Promise<{ run: EngineRun; key: string }> {
    const run = await seedEngineRun(t, 'running');
    await changeContract(t, run.runId, change);
    const { slug } = (await t.app.system.getTenant(parseTenantId(run.tenantId)))!;
    const { tenantGroupId } = await gateway.ensureTenantBudget({
      tenantSlug: slug,
      monthlyBudgetUsd: null,
    });
    const issued = await gateway.createRunKey({
      runId: run.runId,
      labels: {
        tenant: slug,
        project: 'shop',
        intent_id: run.intentCode,
        run_id: run.runId,
        gate: 'G4',
        agent: 'provex-engine',
        data_class: 'internal',
      },
      maxBudgetUsd: '2',
      models: [MODEL, SECOND, EMBEDDING],
      durationMinutes: 60,
      tenantGroupId,
      ...limits,
    });
    return { run, key: issued.key.reveal() };
  }
  const withExtra = (...extra: Interceptor[]) =>
    start({ interceptors: [...builtInChain(), ...extra.map((e) => e.entry)] });

  async function post(
    key: string,
    route: string,
    body: object,
    headers: Record<string, string> = {},
  ): Promise<Answer> {
    rig.reset();
    const response = await fetch(`${rig.url}${route}`, {
      method: 'POST',
      headers: {
        'x-api-key': key,
        authorization: `Bearer ${key}`,
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json',
        ...headers,
      },
      // A redirect is not followed: it would hide which route answered.
      redirect: 'manual',
      body: JSON.stringify(body),
    });
    return { status: response.status, text: await response.text() };
  }
  const chatBody = (over: object = {}) => ({
    model: MODEL,
    max_tokens: 10,
    messages: [{ role: 'user', content: PROMPT }],
    ...over,
  });
  const message = (key: string, over: object = {}) => post(key, '/v1/messages', chatBody(over));

  const eventsOf = async (run: EngineRun) =>
    (await run.scope.runEventsV1.list(run.runId)).filter((e) => e.source === 'interceptor');

  const expectBlocked = (answer: Answer, code?: string) => {
    expect(answer.text).not.toContain(ANSWER);
    if (code !== undefined) {
      expect(answer.status).toBe(400);
      expect(answer.text).toContain(code);
    }
  };

  describe('allow, modify and deny at the three hooks', () => {
    it('allow: LiteLLM asks at every hook and the agent gets the answer', async () => {
      const { run, key } = await start();
      const answer = await message(key);
      expect(answer.status).toBe(200);
      expect(answer.text).toContain(ANSWER);
      expect(rig.hookCalls.map((c) => c.hook).sort()).toEqual([
        'during_llm',
        'post_llm',
        'pre_llm',
      ]);
      expect(await eventsOf(run)).toEqual([]);
    });

    it('modify before the call: the provider gets the new text only', async () => {
      const { run, key } = await withExtra(EXTRA.maskIn);
      expect((await message(key)).status).toBe(200);
      expect(rig.providerCalls).toHaveLength(1);
      expect(rig.providerCalls[0]!.body).toContain(MASKED);
      expect(rig.providerCalls[0]!.body).not.toContain(PROMPT);
      expect((await eventsOf(run)).map((e) => e.event_type)).toEqual(['interceptor_decided']);
    });

    it.each([false, true])(
      'modify after the call blocks, as LiteLLM drops it for a stream (stream: %s)',
      async (stream) => {
        const { key } = await withExtra(EXTRA.maskOut);
        const answer = await message(key, { stream });
        expect(rig.providerCalls).toHaveLength(1);
        expectBlocked(answer);
        expect(answer.text).toContain('interceptor_failed');
      },
    );

    it('deny before the call: the code, nothing of the rule, and no call to the provider', async () => {
      const { run, key } = await start();
      const answer = await message(key, { model: SECOND });
      expectBlocked(answer, 'model_not_allowed');
      expect(answer.text).not.toMatch(/residency|allowed_models|model_policy|sha256/i);
      expect(rig.providerCalls).toEqual([]);
      const events = await eventsOf(run);
      expect(events.map((e) => e.payload)).toEqual([
        expect.objectContaining({
          interceptor_key: 'residency-guard',
          decision: 'deny',
          reason: 'model_not_allowed',
        }),
      ]);
      expect(JSON.stringify([events, lines])).not.toContain(PROMPT);
    });

    it.each([
      ['during', EXTRA.denyDuring, 'test_during', false],
      ['during', EXTRA.denyDuring, 'test_during', true],
      ['after', EXTRA.denyOut, 'test_out', false],
    ] as const)('deny %s the call: the agent gets no answer', async (_, extra, code, stream) => {
      const { key } = await withExtra(extra);
      const answer = await message(key, { stream });
      expectBlocked(answer);
      expect(answer.text).toContain(code);
    });

    it.each(['/v1/messages', '/v1/chat/completions'])(
      'deny after a streamed answer: nothing of it reaches the agent (%s)',
      async (route) => {
        const { key } = await withExtra(EXTRA.denyOut);
        const answer = await post(key, route, chatBody({ stream: true }));
        expect(rig.providerCalls).toHaveLength(1);
        expectBlocked(answer);
      },
    );
  });

  describe('a service that fails blocks the call', () => {
    const faults: Fault[] = ['stopped', 'slow', 'not_json', 'http_500', 'wrong_key'];

    it.each(faults)(
      '%s: no call to the provider',
      async (fault) => {
        const { key } = await start();
        await rig.setFault({ fault });
        const answer = await message(key);
        expect(answer.status).toBeGreaterThanOrEqual(400);
        expectBlocked(answer);
        // `during_llm` runs beside the call, but the call waits for `pre_llm`.
        expect(rig.providerCalls).toEqual([]);
      },
      30_000,
    );

    it.each(
      faults
        .filter((fault) => fault !== 'stopped')
        .flatMap((fault) => [[fault, false] as const, [fault, true] as const]),
    )(
      '%s after the call only (stream: %s): no answer',
      async (fault, stream) => {
        const { key } = await start();
        await rig.setFault({ fault, hook: 'post_llm' });
        const answer = await message(key, { stream });
        expect(rig.providerCalls).toHaveLength(1);
        expectBlocked(answer);
      },
      30_000,
    );
  });

  describe('a run uses its own chain and identity only', () => {
    it('what the agent writes in the request does not change whose run it is', async () => {
      const other = await start({ allowed_models: [MODEL, SECOND] });
      expect((await message(other.key, { model: SECOND })).status).toBe(200);
      const { run, key } = await start();
      const identity = {
        user_api_key_alias: `run-${other.run.runId}`,
        user_api_key_team_id: 'sdlc-tenant-nobody',
      };
      for (const field of ['metadata', 'litellm_metadata', 'request_data']) {
        const answer = await message(key, { model: SECOND, [field]: identity });
        expectBlocked(answer);
        expect(rig.providerCalls, field).toEqual([]);
      }
      const ids = (await eventsOf(run)).length + (await eventsOf(other.run)).length;
      expect((await eventsOf(other.run)).length).toBe(0);
      expect(ids).toBeGreaterThan(0);
    });

    it('the agent cannot turn a guardrail off', async () => {
      const { key } = await start();
      for (const over of [
        { guardrails: [] },
        { disable_global_guardrails: true },
        { metadata: { guardrails: [], disable_global_guardrails: true } },
        { guardrails: { 'provex-pre-llm': false } },
      ]) {
        expectBlocked(await message(key, { model: SECOND, ...over }));
        expect(rig.providerCalls, JSON.stringify(over)).toEqual([]);
      }
    });

    it('a chain with another hash, and a run that ended, are refused', async () => {
      const changed = await start({
        interceptors: [{ ...builtInChain()[0]!, sha256: 'f'.repeat(64) }],
      });
      expectBlocked(await message(changed.key), 'interceptor_chain_mismatch');
      const ended = await start();
      await ended.run.scope.runs.end(ended.run.runId, {
        from: ['running'],
        to: 'failed',
        source: 'runner',
        now: new Date(),
        stopReason: 'agent_failed',
      });
      expectBlocked(await message(ended.key), 'run_not_active');
    });

    it('the master key has no run, so it calls no model', async () => {
      expectBlocked(await message(rig.masterKey), 'run_not_active');
      expect(rig.providerCalls).toEqual([]);
    });
  });

  describe('the open routes (D6)', () => {
    const MODEL_ROUTES: Readonly<Record<string, object>> = {
      '/v1/messages': chatBody(),
      '/v1/chat/completions': chatBody(),
      '/chat/completions': chatBody(),
      '/v1/embeddings': { model: EMBEDDING, input: PROMPT },
      '/embeddings': { model: EMBEDDING, input: PROMPT },
    };

    it('every open route that takes a prompt asks the service first', async () => {
      const { key } = await start({ allowed_models: [MODEL, EMBEDDING] });
      const other = rig.allowedRoutes.filter((route) => !(route in MODEL_ROUTES));
      expect(other.filter((route) => !/^\/(key|team|spend|health)\/|\/info$/.test(route))).toEqual(
        [],
      );
      for (const [route, body] of Object.entries(MODEL_ROUTES)) {
        expect(rig.allowedRoutes).toContain(route);
        expect((await post(key, route, body)).status, route).toBe(200);
        expect(
          rig.hookCalls.map((c) => c.hook),
          route,
        ).toContain('pre_llm');
        const refused = await post(key, route, { ...body, model: SECOND });
        expectBlocked(refused, 'model_not_allowed');
        expect(rig.providerCalls, route).toEqual([]);
      }
    });

    it('the key of a ProvEx Engine run: messages and its own spend, nothing else', async () => {
      const { key } = await start({ allowed_models: [MODEL, EMBEDDING] }, { messagesOnly: true });
      expect((await message(key)).status).toBe(200);
      const info = await fetch(`${rig.url}/key/info`, { headers: { 'x-litellm-api-key': key } });
      expect(info.status).toBe(200);
      // Token IDs: LiteLLM asks no guardrail for them, so the key must not open the route.
      const closed: [string, object][] = [
        ['/v1/embeddings', { model: EMBEDDING, input: [1, 2, 3] }],
        ['/embeddings', { model: EMBEDDING, input: [1, 2, 3] }],
        ['/v1/chat/completions', chatBody()],
        ['/chat/completions', chatBody()],
        ['/v1/messages/count_tokens', chatBody()],
      ];
      for (const [route, body] of closed) {
        expect((await post(key, route, body)).status, route).toBe(403);
        expect(rig.providerCalls, route).toEqual([]);
      }
    });

    // The known limit of ADR-C08 D6. When this test fails, LiteLLM has changed: read D6 again.
    it.each([
      ['image', { type: 'base64', media_type: 'image/png', data: 'AAAA' }],
      ['document', { type: 'text', media_type: 'text/plain', data: PROMPT }],
    ])('a message with only an %s is checked after the call, not before', async (type, source) => {
      const messages = [{ role: 'user', content: [{ type, source }] }];
      const { key } = await start({ interceptors: [] }, { messagesOnly: true });
      const alone = await message(key, { messages });
      expectBlocked(alone, 'interceptor_chain_mismatch');
      expect(rig.hookCalls.map((c) => c.hook)).toEqual(['post_llm']);
      // The engine always sends a system prompt: with any text the chain runs first.
      expectBlocked(await message(key, { messages, system: PROMPT }), 'interceptor_chain_mismatch');
      expect(rig.providerCalls).toEqual([]);
    });

    it('every other route is closed, for the run key and for the master key', async () => {
      const { key } = await start();
      for (const route of [
        '/v1/messages/count_tokens',
        '/v1/responses',
        '/v1/completions',
        '/utils/token_counter',
        '/anthropic/v1/messages',
        '/v1/messages/',
        '/key/update',
        '/key/regenerate',
        '/guardrails',
      ]) {
        for (const secret of [key, rig.masterKey]) {
          const { status } = await post(secret, route, chatBody());
          expect([403, 404, 405, 307], `${route}: ${String(status)}`).toContain(status);
          expect(rig.providerCalls, route).toEqual([]);
        }
      }
    });
  });

  // #121 (ADR-C09): what LiteLLM records is the cost of a run, with its built-in prices of Claude Haiku
  // 4.5: 1 USD per million input tokens, 5 for output; cache writes cost 1.25 (5 minutes) and 2
  // (1 hour) times the input, cache reads 0.1.
  describe('the cost of a run, from the call to cost_records (#121)', () => {
    const usage = (over: object = {}) => ({
      input_tokens: 1000,
      output_tokens: 100,
      cache_read_input_tokens: 0,
      cache_creation_input_tokens: 0,
      ...over,
    });
    const written = (fiveMinutes: number, oneHour: number) =>
      usage({
        cache_creation_input_tokens: fiveMinutes + oneHour,
        cache_creation: {
          ephemeral_5m_input_tokens: fiveMinutes,
          ephemeral_1h_input_tokens: oneHour,
        },
      });
    const controller = () => new CostController({ gateway, db: t.app, now: () => new Date() });

    /** Syncs until the run has `calls` records: LiteLLM writes its spend log in batches. */
    async function recorded(run: EngineRun, calls: number) {
      const from = new Date(Date.now() - 3_600_000);
      await expect
        .poll(
          async () => {
            await controller().syncSpend({ from, to: new Date(Date.now() + 1000) });
            return (await run.scope.costRecords.listForRun(run.runId)).length;
          },
          { timeout: 60_000, interval: 2_000 },
        )
        .toBe(calls);
      const again = await controller().syncSpend({ from, to: new Date(Date.now() + 1000) });
      expect(again.inserted, 'a repeated sync').toBe(0);
      const records = await run.scope.costRecords.listForRun(run.runId);
      return records.map((r) => String(r.cost_usd)).sort();
    }

    it('prices cache writes of both lifetimes and cache reads', async () => {
      const { run, key } = await start({}, { messagesOnly: true });
      rig.scripted.push(
        { usage: written(10_000, 0) },
        { usage: written(0, 10_000) },
        { usage: written(4_000, 6_000) },
        { usage: usage({ cache_read_input_tokens: 10_000 }) },
        { usage: usage() },
      );
      for (let call = 0; call < 5; call += 1) {
        expect((await post(key, '/v1/messages', chatBody())).status).toBe(200);
      }
      expect(await recorded(run, 5)).toEqual([
        '0.001500', // no cache
        '0.002500', // read
        '0.014000', // 5 minutes
        '0.018500', // both
        '0.021500', // 1 hour
      ]);
      expect(await run.scope.costRecords.totalForRun(run.runId)).toBe('0.058000');
    }, 120_000);

    it('a retried call is paid once, and a call without an answer as the provider charges it', async () => {
      const { run, key } = await start({}, { messagesOnly: true });
      // LiteLLM itself tries again after an error of the provider.
      rig.scripted.push({ fail: 529 }, { usage: usage() });
      expect((await post(key, '/v1/messages', chatBody())).status).toBe(200);
      expect(rig.providerCalls).toHaveLength(2);

      // The agent gives up waiting; the provider still does the work.
      rig.scripted.push({ afterMs: 2_000, usage: usage({ output_tokens: 300 }) });
      await expect(
        fetch(`${rig.url}/v1/messages`, {
          method: 'POST',
          headers: { 'x-api-key': key, 'content-type': 'application/json' },
          body: JSON.stringify(chatBody()),
          signal: AbortSignal.timeout(1_000),
        }),
      ).rejects.toThrow();

      // The provider never answers: nothing was paid.
      rig.scripted.push(...Array.from({ length: 5 }, () => ({ fail: 'hang_up' }) as const));
      const status = (await post(key, '/v1/messages', chatBody())).status;
      rig.scripted.length = 0;
      expect(status).toBeGreaterThanOrEqual(500);

      expect(await recorded(run, 3)).toEqual(['0.000000', '0.001500', '0.002500']);
    }, 120_000);
  });

  it(`p95 of the chain is below ${String(BUDGET_MS)} ms`, async () => {
    // A chain that changes the prompt, so it writes an event for every call.
    const { key } = await withExtra(EXTRA.maskIn);
    await message(key);
    rig.reset();
    const calls: HookCallList = [];
    const ROUNDS = 40;
    const PARALLEL = 5;
    for (let round = 0; round < ROUNDS; round++) {
      await Promise.all(Array.from({ length: PARALLEL }, () => message(key)));
      // `message` resets the list when it starts, so the whole round is still there.
      calls.push(...rig.hookCalls);
    }
    const p95 = (hook: string) => {
      const ms = calls.filter((c) => c.hook === hook).map((c) => c.ms);
      expect(ms).toHaveLength(ROUNDS * PARALLEL);
      return ms.sort((a, b) => a - b)[Math.ceil(ms.length * 0.95) - 1]!;
    };
    const hooks = ['pre_llm', 'during_llm', 'post_llm'].map((h) => [h, p95(h)] as const);
    const sum = hooks.reduce((total, [, ms]) => total + ms, 0);
    process.stderr.write(
      `#122 p95 of ${String(ROUNDS * PARALLEL)} calls: ` +
        `${hooks.map(([h, ms]) => `${h} ${ms.toFixed(1)} ms`).join(', ')}, sum ${sum.toFixed(1)} ms\n`,
    );
    // The sum of the three is more than any real call waits: during_llm runs beside the model.
    expect(sum).toBeLessThan(BUDGET_MS);
  }, 120_000);
});

type HookCallList = { readonly hook: string; readonly ms: number }[];
