// The recorder every branch goes through, and the fakes of phase 1: upstream and guardrail. All
// listen on loopback. Request bodies stay in memory, and only where phase 1 asks for them.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { Branch, CallKey, RecorderRow } from './types.js';

export const PORTS = { recorder: 4200, b: 4201, c: 4202, upstream: 4203, guardrail: 4204 } as const;

/** What the guardrail of phase 1 looks for; the driver writes the same text. */
export const REDACTION = {
  from: 'SPIKE-PLACEHOLDER-TO-REPLACE',
  to: '[REDACTED]',
} as const;

const ROUTE = /^\/([abc])\/([A-Za-z0-9-]+)\/(\d+)\/(\d+)\/(\d+)\/v1\/messages$/;
const FORWARDED = ['x-api-key', 'anthropic-version', 'anthropic-beta', 'content-type'] as const;

async function readBody(request: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

function sendJson(
  response: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): void {
  response.writeHead(status, { 'content-type': 'application/json', ...headers });
  response.end(JSON.stringify(body));
}

type Handler = (request: IncomingMessage, response: ServerResponse, body: Buffer) => unknown;

async function listen(port: number, name: string, handle: Handler): Promise<Server> {
  const server = createServer((request, response) => {
    void (async () => {
      try {
        await handle(request, response, await readBody(request));
      } catch (error) {
        // The code only: a message could quote a header or a body.
        console.error(`${name}: request failed (${(error as { code?: string }).code ?? 'error'})`);
        response.destroy();
      }
    })();
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  return server;
}

function parseObject(text: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(text);
    return value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** LiteLLM writes the text `None` into a header it has no value for. */
function milliseconds(header: string | null): number | null {
  const value = header === null || header.trim() === '' ? Number.NaN : Number(header);
  return Number.isFinite(value) ? value : null;
}

export function callKey(path: string): CallKey | null {
  const match = ROUTE.exec(path);
  if (!match) return null;
  const [, branch, scenario = '', conversation, turn, attempt] = match;
  return {
    branch: branch as Branch,
    scenario,
    conversation: Number(conversation),
    turn: Number(turn),
    attempt: Number(attempt),
  };
}

/** Fix step 2 (plan, section 7): BP4 by hand on the last block, as body.rs does for Bedrock. */
export function moveAutomaticBreakpoint(body: string): string {
  const { cache_control: marker, ...request } = JSON.parse(body) as {
    cache_control?: unknown;
    messages?: { content?: unknown }[];
  };
  const blocks = request.messages?.at(-1)?.content;
  if (marker === undefined || !Array.isArray(blocks) || blocks.length === 0) return body;
  const content = blocks as Record<string, unknown>[];
  const last = { cache_control: marker, ...content.at(-1) };
  const messages = request.messages?.map((message, index, all) =>
    index === all.length - 1 ? { ...message, content: [...content.slice(0, -1), last] } : message,
  );
  return JSON.stringify({ ...request, messages });
}

export interface RecorderOptions {
  /** Where each branch goes, without `/v1/messages`. */
  readonly targets: Readonly<Record<Branch, string>>;
  readonly onRow: (row: RecorderRow) => void;
  /** Applied to the body before it is forwarded, on every branch. */
  readonly rewrite?: (body: string) => string;
  /** Phase 1 only. Gets the body as forwarded. */
  readonly onSent?: (key: CallKey, body: string) => void;
}

/** Forwards the body as it came, unless `rewrite` is set, and notes status, time, `usage` and LiteLLM's headers. */
export function startRecorder(port: number, options: RecorderOptions): Promise<Server> {
  return listen(port, 'recorder', async (request, response, body) => {
    const key = callKey(request.url ?? '');
    if (!key || request.method !== 'POST') {
      sendJson(response, 404, { error: 'unknown route' });
      return;
    }
    const original = body.toString('utf8');
    const forwarded = options.rewrite?.(original) ?? original;
    options.onSent?.(key, forwarded);
    const headers: Record<string, string> = { 'accept-encoding': 'identity' };
    for (const name of FORWARDED) {
      const value = request.headers[name];
      if (typeof value === 'string') headers[name] = value;
    }
    const at = new Date().toISOString();
    const started = performance.now();
    const answer = await fetch(`${options.targets[key.branch]}/v1/messages`, {
      method: 'POST',
      headers,
      body: forwarded,
      redirect: 'error',
    });
    const text = await answer.text();
    const duration = performance.now() - started;
    const parsed = parseObject(text);
    options.onRow({
      ...key,
      at,
      status: answer.status,
      duration_ms: Math.round(duration),
      usage: parsed.usage ?? null,
      message_id: typeof parsed.id === 'string' ? parsed.id : null,
      overhead_ms: milliseconds(answer.headers.get('x-litellm-overhead-duration-ms')),
      litellm_version: answer.headers.get('x-litellm-version'),
      litellm_retries: answer.headers.get('x-litellm-attempted-retries'),
    });
    const retryAfter = answer.headers.get('retry-after');
    response.writeHead(answer.status, {
      'content-type': answer.headers.get('content-type') ?? 'application/json',
      ...(retryAfter === null ? {} : { 'retry-after': retryAfter }),
    });
    response.end(text);
  });
}

export type UpstreamMode = 'ok' | '429' | '529' | '400';

const UPSTREAM_ERRORS = {
  '429': { status: 429, type: 'rate_limit_error', headers: { 'retry-after': '7' } },
  '529': { status: 529, type: 'overloaded_error', headers: {} },
  '400': { status: 400, type: 'invalid_request_error', headers: {} },
} as const;

export interface FakeUpstream {
  readonly server: Server;
  /** One entry per request received, in order. */
  readonly received: { readonly body: string; readonly usage: unknown }[];
  mode: UpstreamMode;
}

/** Stands in for the Claude API: keeps each body and answers with a `usage` no other call has. */
export async function startUpstream(port: number): Promise<FakeUpstream> {
  const received: { body: string; usage: unknown }[] = [];
  const state: { mode: UpstreamMode } = { mode: 'ok' };
  const server = await listen(port, 'upstream', (request, response, body) => {
    if (request.url !== '/v1/messages') {
      sendJson(response, 404, { error: 'unknown route' });
      return;
    }
    const n = received.length + 1;
    if (state.mode !== 'ok') {
      const error = UPSTREAM_ERRORS[state.mode];
      received.push({ body: body.toString('utf8'), usage: null });
      sendJson(
        response,
        error.status,
        { type: 'error', error: { type: error.type, message: 'made up by the spike' } },
        error.headers,
      );
      return;
    }
    const usage = {
      input_tokens: 10 + n,
      output_tokens: 5 + n,
      cache_read_input_tokens: 1000 + n,
      cache_creation_input_tokens: 500 + 2 * n,
      cache_creation: { ephemeral_5m_input_tokens: 200 + n, ephemeral_1h_input_tokens: 300 + n },
    };
    received.push({ body: body.toString('utf8'), usage });
    sendJson(response, 200, {
      id: `msg_spike_${process.pid}_${n}`,
      type: 'message',
      role: 'assistant',
      model: parseObject(body.toString('utf8')).model,
      content: [{ type: 'text', text: 'ok' }],
      stop_reason: 'end_turn',
      stop_sequence: null,
      usage,
    });
  });
  return {
    server,
    received,
    get mode() {
      return state.mode;
    },
    set mode(mode) {
      state.mode = mode;
    },
  };
}

/** `none`: no change, no texts. `echo`: every text back as it came. `replace`: REDACTION. */
export type GuardrailMode = 'none' | 'echo' | 'replace';

export interface FakeGuardrail {
  readonly server: Server;
  calls: number;
  mode: GuardrailMode;
}

export async function startGuardrail(port: number): Promise<FakeGuardrail> {
  const state: { calls: number; mode: GuardrailMode } = { calls: 0, mode: 'echo' };
  const server = await listen(port, 'guardrail', (_request, response, body) => {
    state.calls += 1;
    const { texts } = parseObject(body.toString('utf8'));
    if (state.mode === 'none' || !Array.isArray(texts)) {
      sendJson(response, 200, { action: 'NONE' });
      return;
    }
    if (state.mode === 'echo') {
      sendJson(response, 200, { action: 'NONE', texts });
      return;
    }
    const replaced = texts.map((text: unknown) =>
      typeof text === 'string' ? text.replaceAll(REDACTION.from, REDACTION.to) : text,
    );
    sendJson(response, 200, { action: 'GUARDRAIL_INTERVENED', texts: replaced });
  });
  return Object.assign(state, { server });
}

export async function stop(...servers: readonly Server[]): Promise<void> {
  await Promise.all(
    servers.map(
      (server) =>
        new Promise<void>((resolve) => {
          server.close(() => resolve());
          server.closeAllConnections();
        }),
    ),
  );
}
