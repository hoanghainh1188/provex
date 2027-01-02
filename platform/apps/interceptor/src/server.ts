// The HTTP side of the Interceptor Service (issue #122, design/ADR-C08 D1, D3, D9). Every request of LiteLLM
// gets one of the three known answers: whatever goes wrong here is BLOCKED with a code.
import { createHash, timingSafeEqual } from 'node:crypto';
import http from 'node:http';

import {
  GUARDRAIL_PATH,
  guardrailAnswer,
  parseGuardrailRequest,
} from '@provex/adapter-model-litellm';
import { INTERCEPTOR_FAILED, LLM_HOOKS, type GatewayDecision, type LlmHook } from '@provex/core';
import type { RedactedSecret } from '@provex/platform-contracts';

import type { Decide, ServiceLog } from './decide.js';
import type { ChainHistogram } from './histogram.js';

/** LiteLLM waits 3 seconds (`config.ctmpl`), so the service answers with its own code before. */
const DEADLINE_MS = 2_500;
/** Kept of the deadline for the database, before and after the chain. */
const DATABASE_MS = 500;
/** A prompt of a model with a large context, several times in one request. */
const MAX_BODY_BYTES = 32 * 1024 * 1024;

export interface InterceptorServerDeps {
  readonly decide: Decide;
  /** True when the service can decide. */
  readonly ready: () => Promise<boolean>;
  readonly serviceKey: RedactedSecret;
  readonly histogram: ChainHistogram;
  readonly log: ServiceLog;
  readonly deadlineMs?: number;
  readonly maxBodyBytes?: number;
}

const FAILED: GatewayDecision = { outcome: 'deny', reason: INTERCEPTOR_FAILED };

/** The reason a request was blocked without a decision: a code for the log. */
class CallFailed extends Error {
  constructor(readonly reason: 'body_too_large' | 'bad_request' | 'deadline') {
    super(reason);
  }
}

const digest = (value: string) => createHash('sha256').update(value, 'utf8').digest();

function send(res: http.ServerResponse, status: number, type: string, body: string): void {
  res.writeHead(status, { 'content-type': type, 'content-length': Buffer.byteLength(body) });
  res.end(body);
}
const sendJson = (res: http.ServerResponse, status: number, body: unknown) =>
  send(res, status, 'application/json', JSON.stringify(body));

async function readBody(req: http.IncomingMessage, limit: number): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    // The rest is still read, and thrown away, so LiteLLM gets the answer and not a broken pipe.
    if (size <= limit) chunks.push(chunk);
    else chunks.length = 0;
  }
  if (size > limit) throw new CallFailed('body_too_large');
  return Buffer.concat(chunks).toString('utf8');
}

async function within<T>(ms: number, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const late = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      run(late.signal),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          late.abort();
          reject(new CallFailed('deadline'));
        }, ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export function createInterceptorServer(deps: InterceptorServerDeps): http.Server {
  const { decide, histogram, log } = deps;
  const deadlineMs = deps.deadlineMs ?? DEADLINE_MS;
  const maxBodyBytes = deps.maxBodyBytes ?? MAX_BODY_BYTES;
  const key = digest(deps.serviceKey.reveal());
  const hooks = new Map<string, LlmHook>(LLM_HOOKS.map((h) => [`/${h}${GUARDRAIL_PATH}`, h]));

  const isLiteLLM = (req: http.IncomingMessage) => {
    const given = req.headers['x-api-key'];
    return typeof given === 'string' && timingSafeEqual(digest(given), key);
  };

  async function guard(hook: LlmHook, req: http.IncomingMessage): Promise<GatewayDecision> {
    const started = performance.now();
    let outcome: GatewayDecision['outcome'] | 'failed' = 'failed';
    try {
      const request = parseGuardrailRequest(await readBody(req, maxBodyBytes));
      if (request === undefined) throw new CallFailed('bad_request');
      const budgetMs = Math.max(deadlineMs - DATABASE_MS, 0);
      const decision = await within(deadlineMs, (signal) =>
        decide({ hook, ...request }, { budgetMs, signal }),
      );
      outcome = decision.outcome;
      return decision;
    } catch (error) {
      // Never the message: it may hold a part of the prompt or of a query.
      const reason = error instanceof CallFailed ? error.reason : 'error';
      log('error', 'interceptor.call_failed', { hook, reason });
      return FAILED;
    } finally {
      histogram.observe(hook, outcome, performance.now() - started);
    }
  }

  async function handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const path = (req.url ?? '').split('?')[0]!;
    if (req.method === 'GET' && path === '/health/ready') {
      const ok = await deps.ready().catch(() => false);
      return sendJson(res, ok ? 200 : 503, { ready: ok });
    }
    if (req.method === 'GET' && path === '/metrics') {
      return send(res, 200, 'text/plain; version=0.0.4', histogram.render());
    }
    const hook = req.method === 'POST' ? hooks.get(path) : undefined;
    if (hook === undefined) return sendJson(res, 404, { error: 'not_found' });
    if (!isLiteLLM(req)) {
      log('warn', 'interceptor.key_refused', { hook });
      return sendJson(res, 401, { error: 'unauthorized' });
    }
    return sendJson(res, 200, guardrailAnswer(await guard(hook, req)));
  }

  return http.createServer((req, res) => {
    handle(req, res).catch(() => {
      log('error', 'interceptor.answer_failed');
      res.destroy();
    });
  });
}
