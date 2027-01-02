// Runs the chain of a contract for one hook of one model call (issue #122, design/ADR-C08 D3). Whatever is
// not a decision of the right shape, in time, is a failure of that interceptor; `on_failure` says
// what follows.
import {
  INTERCEPTOR_FAILED,
  type GatewayDecision,
  type Interceptor,
  type InterceptorCall,
  type InterceptorDecision,
  type InterceptorEvent,
} from './types.js';

export type ChainResult = GatewayDecision & { readonly events: readonly InterceptorEvent[] };

type Failure = Extract<InterceptorEvent, { type: 'interceptor_failed' }>['payload']['reason'];

/** The `code` of `contracts/schema/common.schema.json`. */
const CODE = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/;

const TIMED_OUT = Symbol('timed out');

/** The decision when its shape is right for this call, otherwise undefined. */
function checked(value: unknown, call: InterceptorCall): InterceptorDecision | undefined {
  const given = value as
    { decision?: unknown; texts?: unknown; reason?: unknown } | null | undefined;
  switch (given?.decision) {
    case 'allow':
      return { decision: 'allow' };
    case 'deny':
      return typeof given.reason === 'string' && CODE.test(given.reason)
        ? { decision: 'deny', reason: given.reason }
        : undefined;
    case 'modify': {
      const texts: unknown = given.texts;
      // Only a prompt that has not left can be changed. Of a streamed answer LiteLLM drops the changed
      // texts and hands on the original, and it does not say which answer is a stream.
      if (call.hook !== 'pre_llm' || !Array.isArray(texts)) return undefined;
      if (texts.length !== call.texts.length) return undefined;
      return texts.every((text): text is string => typeof text === 'string')
        ? { decision: 'modify', texts: [...texts] }
        : undefined;
    }
    default:
      return undefined;
  }
}

async function decide(
  interceptor: Interceptor,
  call: InterceptorCall,
  limitMs: number,
): Promise<InterceptorDecision | Failure> {
  if (limitMs <= 0) return 'timeout';
  const started = performance.now();
  let timer: NodeJS.Timeout | undefined;
  try {
    const answer: unknown = await Promise.race([
      // Inside a promise, so an interceptor that throws at once is handled like one that rejects.
      Promise.resolve().then(() => interceptor.run(call)),
      new Promise((resolve) => {
        timer = setTimeout(resolve, limitMs, TIMED_OUT);
      }),
    ]);
    // Code that never yields cannot be interrupted: its answer comes too late.
    if (answer === TIMED_OUT || performance.now() - started > limitMs) return 'timeout';
    return checked(answer, call) ?? 'bad_response';
  } catch {
    // Its message may hold content, so only the code `error` goes on.
    return 'error';
  } finally {
    clearTimeout(timer);
  }
}

/** `budgetMs`: the time the whole chain has, whatever the timeouts of its entries. */
export async function runChain(
  chain: readonly Interceptor[],
  call: InterceptorCall,
  { budgetMs }: { readonly budgetMs: number },
): Promise<ChainResult> {
  const deadline = performance.now() + budgetMs;
  const events: InterceptorEvent[] = [];
  let current = call;
  let modified = false;

  const ofHook = chain
    .filter(({ entry }) => entry.hook === call.hook)
    .sort((a, b) => a.entry.order - b.entry.order);
  for (const interceptor of ofHook) {
    const { entry } = interceptor;
    const { interceptor_key, interceptor_version, on_failure } = entry;
    const started = performance.now();
    const limitMs = Math.min(entry.timeout_ms, deadline - started);
    const answer = await decide(interceptor, current, limitMs);

    if (typeof answer === 'string') {
      const payload = { interceptor_key, hook: call.hook, reason: answer, on_failure };
      events.push({ type: 'interceptor_failed', payload });
      if (on_failure === 'fail_open') continue;
      return { outcome: 'deny', reason: INTERCEPTOR_FAILED, events };
    }
    if (answer.decision === 'allow') continue;

    events.push({
      type: 'interceptor_decided',
      payload: {
        interceptor_key,
        interceptor_version,
        hook: call.hook,
        decision: answer.decision,
        duration_ms: Math.round(performance.now() - started),
        ...(answer.decision === 'deny' ? { reason: answer.reason } : {}),
      },
    });
    if (answer.decision === 'deny') return { outcome: 'deny', reason: answer.reason, events };
    current = { ...current, texts: answer.texts };
    modified = true;
  }
  return modified
    ? { outcome: 'modify', texts: current.texts, events }
    : { outcome: 'allow', events };
}
