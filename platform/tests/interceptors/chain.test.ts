// #122 (ADR-C08 D3): how the chain of a contract runs. Only a result of the right shape goes on.
import { describe, expect, it, vi } from 'vitest';

import {
  runChain,
  type Interceptor,
  type InterceptorCall,
  type InterceptorDecision,
} from '../../packages/core/src/interceptors/index.js';

const CALL: InterceptorCall = {
  hook: 'pre_llm',
  model: 'm',
  texts: ['one', 'two'],
  contract: { model_policy: { kind: 'any', prefixes: [] }, allowed_models: ['m'] },
  providerTypes: new Map(),
};

function interceptor(
  key: string,
  run: Interceptor['run'],
  entry: Partial<Interceptor['entry']> = {},
): Interceptor {
  return {
    entry: {
      interceptor_key: key,
      interceptor_version: '1.0.0',
      sha256: 'a'.repeat(64),
      hook: 'pre_llm',
      order: 0,
      on_failure: 'fail_closed',
      timeout_ms: 30,
      ...entry,
    },
    run,
  };
}

const returning = (value: unknown) => () => value as InterceptorDecision;
const allow = returning({ decision: 'allow' });
const never = () => new Promise<InterceptorDecision>(() => undefined);
const run = (chain: readonly Interceptor[], call = CALL, budgetMs = 1_000) =>
  runChain(chain, call, { budgetMs });

describe('the order and the three decisions', () => {
  it('runs in the order of the contract, whatever the order of the list', async () => {
    const seen: string[] = [];
    const named = (key: string, order: number) =>
      interceptor(
        key,
        () => {
          seen.push(key);
          return { decision: 'allow' };
        },
        { order },
      );
    const result = await run([named('last', 20), named('first', 0), named('middle', 10)]);
    expect(seen).toEqual(['first', 'middle', 'last']);
    expect(result).toEqual({ outcome: 'allow', events: [] });
  });

  it('runs only the interceptors of the hook', async () => {
    const other = vi.fn(allow);
    await run([interceptor('post', other, { hook: 'post_llm' })]);
    expect(other).not.toHaveBeenCalled();
  });

  it('modify: the next interceptor sees the changed texts', async () => {
    const second = vi.fn(allow);
    const result = await run([
      interceptor('mask', returning({ decision: 'modify', texts: ['one', '***'] })),
      interceptor('next', second, { order: 1 }),
    ]);
    expect(second).toHaveBeenCalledWith(expect.objectContaining({ texts: ['one', '***'] }));
    expect(result).toEqual({
      outcome: 'modify',
      texts: ['one', '***'],
      events: [
        {
          type: 'interceptor_decided',
          payload: {
            interceptor_key: 'mask',
            interceptor_version: '1.0.0',
            hook: 'pre_llm',
            decision: 'modify',
            duration_ms: expect.any(Number) as number,
          },
        },
      ],
    });
    expect(JSON.stringify(result.events)).not.toContain('***');
  });

  it('deny stops the chain; the answer is the reason code', async () => {
    const after = vi.fn(allow);
    const result = await run([
      interceptor('guard', returning({ decision: 'deny', reason: 'model_not_allowed' })),
      interceptor('after', after, { order: 1 }),
    ]);
    expect(after).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      outcome: 'deny',
      reason: 'model_not_allowed',
      events: [{ payload: { decision: 'deny', reason: 'model_not_allowed' } }],
    });
  });
});

describe('a failing interceptor', () => {
  const failures: [string, string, Interceptor['run']][] = [
    [
      'throws',
      'error',
      () => {
        throw new Error('rule internals');
      },
    ],
    ['rejects', 'error', () => Promise.reject(new Error('rule internals'))],
    ['is slow', 'timeout', never],
    ['returns nothing', 'bad_response', returning(undefined)],
    ['returns an empty object', 'bad_response', returning({})],
    ['returns an unknown decision', 'bad_response', returning({ decision: 'escalate' })],
    ['denies without a code', 'bad_response', returning({ decision: 'deny' })],
    ['denies with free text', 'bad_response', returning({ decision: 'deny', reason: 'no, sorry' })],
    ['drops a text', 'bad_response', returning({ decision: 'modify', texts: ['one'] })],
    [
      'changes a text to a number',
      'bad_response',
      returning({ decision: 'modify', texts: ['one', 2] }),
    ],
  ];

  it.each(failures)('that %s blocks when it is fail_closed', async (_, reason, bad) => {
    const after = vi.fn(allow);
    const result = await run([interceptor('bad', bad), interceptor('after', after, { order: 1 })]);
    expect(after).not.toHaveBeenCalled();
    expect(result).toEqual({
      outcome: 'deny',
      reason: 'interceptor_failed',
      events: [
        {
          type: 'interceptor_failed',
          payload: { interceptor_key: 'bad', hook: 'pre_llm', reason, on_failure: 'fail_closed' },
        },
      ],
    });
  });

  it.each(failures)('that %s is passed when it is fail_open', async (_, reason, bad) => {
    const after = vi.fn(allow);
    const result = await run([
      interceptor('bad', bad, { on_failure: 'fail_open' }),
      interceptor('after', after, { order: 1 }),
    ]);
    expect(after).toHaveBeenCalledWith(CALL);
    expect(result).toMatchObject({
      outcome: 'allow',
      events: [{ type: 'interceptor_failed', payload: { reason, on_failure: 'fail_open' } }],
    });
  });

  // The prompt has already left, and LiteLLM drops the changed texts of a streamed answer.
  it.each(['during_llm', 'post_llm'] as const)('%s may not modify', async (hook) => {
    const mask = interceptor('mask', returning({ decision: 'modify', texts: ['x', 'y'] }), {
      hook,
    });
    expect(await run([mask], { ...CALL, hook })).toMatchObject({
      outcome: 'deny',
      reason: 'interceptor_failed',
      events: [{ payload: { reason: 'bad_response' } }],
    });
  });

  it('that blocks the process past its timeout has timed out, even with an answer', async () => {
    const busy = interceptor('busy', () => {
      const end = performance.now() + 40;
      while (performance.now() < end);
      return { decision: 'allow' };
    });
    expect(await run([busy])).toMatchObject({
      outcome: 'deny',
      events: [{ payload: { reason: 'timeout' } }],
    });
  });

  it('the whole chain has one budget, shorter than the timeouts of the contract', async () => {
    const started = performance.now();
    const result = await run([interceptor('slow', never, { timeout_ms: 30_000 })], CALL, 30);
    expect(performance.now() - started).toBeLessThan(1_000);
    expect(result).toMatchObject({ outcome: 'deny', events: [{ payload: { reason: 'timeout' } }] });
  });
});
