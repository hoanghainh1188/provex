// #122 (ADR-C08 D1, D3, D9): the HTTP side of the Interceptor Service, without a database.
import type { AddressInfo } from 'node:net';
import type http from 'node:http';

import { Redacted } from '@provex/secrets';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  ChainHistogram,
  createInterceptorServer,
  type Decide,
  type InterceptorServerDeps,
} from '../../apps/interceptor/src/index.js';

const KEY = 'service-key-canary-0123456789';
const PROMPT = 'prompt-canary';
const RUN = '0b9d4f8e-1c2a-4b7e-9f10-2a3b4c5d6e7f';
const GUARDRAIL = '/beta/litellm_basic_guardrail_api';

const BODY = {
  model: 'claude',
  texts: [PROMPT],
  request_data: { user_api_key_alias: `run-${RUN}`, user_api_key_team_id: 'sdlc-tenant-acme' },
};

let server: http.Server | undefined;
afterEach(async () => {
  await new Promise((done) => (server ? server.close(done) : done(undefined)));
  server = undefined;
});

async function start(decide: Decide, extra: Partial<InterceptorServerDeps> = {}) {
  const lines: string[] = [];
  const histogram = new ChainHistogram();
  server = createInterceptorServer({
    decide,
    ready: () => Promise.resolve(true),
    serviceKey: new Redacted(KEY),
    histogram,
    log: (level, event, fields) => void lines.push(JSON.stringify({ level, event, ...fields })),
    ...extra,
  });
  await new Promise<void>((done) => server!.listen(0, '127.0.0.1', done));
  const url = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  const call = (path: string, init: RequestInit = {}) =>
    fetch(url + path, {
      method: 'POST',
      headers: { 'x-api-key': KEY, 'content-type': 'application/json' },
      body: JSON.stringify(BODY),
      ...init,
    });
  return { call, url, lines, histogram };
}

const allow = vi.fn<Decide>(() => Promise.resolve({ outcome: 'allow' }));
const BLOCKED = { action: 'BLOCKED', blocked_reason: 'interceptor_failed' };

describe('the three hooks', () => {
  it.each(['pre_llm', 'during_llm', 'post_llm'])('%s comes from the path', async (hook) => {
    const decide = vi.fn<Decide>(() => Promise.resolve({ outcome: 'allow' }));
    const { call } = await start(decide);
    const response = await call(`/${hook}${GUARDRAIL}`, {
      body: JSON.stringify({ ...BODY, hook: 'evil' }),
    });
    expect([response.status, await response.json()]).toEqual([200, { action: 'NONE' }]);
    expect(decide.mock.calls[0]?.[0]).toMatchObject({ hook, model: 'claude', texts: [PROMPT] });
  });

  it('another path or method is unknown', async () => {
    const { call } = await start(allow);
    expect((await call(`/pre_tool${GUARDRAIL}`)).status).toBe(404);
    expect((await call('/pre_llm')).status).toBe(404);
    expect((await call(`/pre_llm${GUARDRAIL}`, { method: 'PUT' })).status).toBe(404);
  });
});

describe('the service key', () => {
  it.each([undefined, '', 'wrong', `${KEY}x`])(
    '%j is refused before the body is read',
    async (key) => {
      const decide = vi.fn<Decide>(() => Promise.resolve({ outcome: 'allow' }));
      const { call } = await start(decide);
      const response = await call(`/pre_llm${GUARDRAIL}`, {
        headers: key === undefined ? {} : { 'x-api-key': key },
      });
      expect(response.status).toBe(401);
      expect(await response.text()).not.toContain('NONE');
      expect(decide).not.toHaveBeenCalled();
    },
  );
});

describe('whatever goes wrong blocks the call, with a code only', () => {
  it('a bad body', async () => {
    const { call } = await start(allow);
    const response = await call(`/pre_llm${GUARDRAIL}`, { body: '{}' });
    expect([response.status, await response.json()]).toEqual([200, BLOCKED]);
  });

  it('a body over the limit', async () => {
    const { call } = await start(allow, { maxBodyBytes: 64 });
    expect(await (await call(`/pre_llm${GUARDRAIL}`)).json()).toEqual(BLOCKED);
  });

  it('an error nobody expected', async () => {
    const { call, lines } = await start(() => Promise.reject(new Error(`boom ${PROMPT}`)));
    expect(await (await call(`/pre_llm${GUARDRAIL}`)).json()).toEqual(BLOCKED);
    expect(lines.join()).toContain('interceptor.call_failed');
    expect(lines.join()).not.toContain(PROMPT);
  });

  it('no decision before the deadline of the service', async () => {
    const { call } = await start(() => new Promise(() => undefined), { deadlineMs: 50 });
    expect(await (await call(`/pre_llm${GUARDRAIL}`)).json()).toEqual(BLOCKED);
  });

  it('tells a late decision that the call is already blocked', async () => {
    let signal: AbortSignal | undefined;
    const { call } = await start(
      (_, limits) => {
        signal = limits.signal;
        return new Promise(() => undefined);
      },
      { deadlineMs: 50 },
    );
    await call(`/pre_llm${GUARDRAIL}`);
    expect(signal?.aborted).toBe(true);
  });
});

describe('health and metrics', () => {
  it('is ready only while the database answers', async () => {
    let ok = true;
    const { url } = await start(allow, { ready: () => Promise.resolve(ok) });
    expect((await fetch(`${url}/health/ready`)).status).toBe(200);
    ok = false;
    expect((await fetch(`${url}/health/ready`)).status).toBe(503);
  });

  it('counts the time of every decision by hook and outcome, without content', async () => {
    const { call, url } = await start(() =>
      Promise.resolve({ outcome: 'deny', reason: 'model_not_allowed' }),
    );
    await call(`/pre_llm${GUARDRAIL}`);
    const text = await (await fetch(`${url}/metrics`)).text();
    expect(text).toContain('provex_interceptor_chain_ms_count{hook="pre_llm",outcome="deny"} 1');
    expect(text).toContain('le="300"');
    expect(text).not.toContain(PROMPT);
    expect(text).not.toContain(RUN);
  });
});
