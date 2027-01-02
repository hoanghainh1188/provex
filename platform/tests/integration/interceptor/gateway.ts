// The rig of gateway-live.test.ts (#122): a real LiteLLM with its own PostgreSQL in a throw-away Docker
// network, and on this machine a stub model provider and a front for the Interceptor Service that can
// fail on purpose. LiteLLM's open routes and guardrails are those of the production template.
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';

import { gatewaySettings } from '../../deploy/litellm-template';
import { loadCompose, readDeployFile } from '../../deploy/compose';

const HOST = 'host.docker.internal';
// Docker Desktop reaches the loopback address of the machine; on Linux the host gateway does not.
const BIND = process.platform === 'darwin' ? '127.0.0.1' : '0.0.0.0';
const START_MS = 180_000;

/** What the provider answers; a test looks for it in what the agent got. */
export const ANSWER = 'answer-canary';
export const MASKED = 'masked';

export type Fault = 'none' | 'stopped' | 'slow' | 'not_json' | 'http_500' | 'wrong_key';
/** At every hook, or at one. */
export interface FaultAt {
  readonly fault: Fault;
  readonly hook?: string;
}

function docker(...args: string[]): string {
  const r = spawnSync('docker', args, { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`docker ${args[0] ?? ''} failed: ${r.stderr}`);
  return r.stdout.trim();
}

const body = async (req: http.IncomingMessage): Promise<string> => {
  const chunks: Buffer[] = [];
  for await (const chunk of req as AsyncIterable<Buffer>) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
};

const listen = (server: http.Server, port = 0): Promise<number> =>
  new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, BIND, () => resolve((server.address() as AddressInfo).port));
  });

export interface ProviderCall {
  readonly url: string;
  readonly body: string;
}

/** What the provider does with one call to `/v1/messages`, instead of its usual answer (#121). */
export interface MessageAnswer {
  /** An error status, or `hang_up`: the connection is closed without an answer. */
  readonly fail?: number | 'hang_up';
  readonly afterMs?: number;
  readonly usage?: object;
}

/** A provider in the OpenAI and the Anthropic format, with streams. Remembers what it was sent. */
function provider(calls: ProviderCall[], scripted: MessageAnswer[]): http.Server {
  const answer = async (req: http.IncomingMessage, res: http.ServerResponse): Promise<void> => {
    const raw = await body(req);
    const url = req.url ?? '';
    calls.push({ url, body: raw });
    const { model, stream } = JSON.parse(raw) as { model: string; stream?: boolean };
    const events = (list: readonly (readonly [string | undefined, unknown])[]) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      for (const [event, data] of list) {
        const text = typeof data === 'string' ? data : JSON.stringify(data);
        res.write(`${event === undefined ? '' : `event: ${event}\n`}data: ${text}\n\n`);
      }
      res.end();
    };
    const json = (value: unknown) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(value));
    };
    if (url.includes('/embeddings')) {
      return json({
        object: 'list',
        model,
        data: [{ object: 'embedding', index: 0, embedding: [0.1] }],
        usage: { prompt_tokens: 1, total_tokens: 1 },
      });
    }
    const script = url.includes('/messages') ? scripted.shift() : undefined;
    if (script !== undefined) {
      if (script.fail === 'hang_up') return void res.destroy();
      if (script.fail !== undefined) {
        res.writeHead(script.fail, { 'content-type': 'application/json' });
        return void res.end('{"type":"error","error":{"type":"overloaded_error","message":"x"}}');
      }
      // An ID per answer, as a real provider gives: LiteLLM's spend log has one row per ID.
      const id = `msg_${crypto.randomUUID()}`;
      if (script.afterMs) await new Promise((resolve) => setTimeout(resolve, script.afterMs));
      return json({
        ...{ id, type: 'message', role: 'assistant', model },
        content: [{ type: 'text', text: ANSWER }],
        stop_reason: 'end_turn',
        stop_sequence: null,
        usage: script.usage,
      });
    }
    if (url.includes('/messages')) {
      const message = { id: 'msg_1', type: 'message', role: 'assistant', model };
      if (stream !== true) {
        return json({
          ...message,
          content: [{ type: 'text', text: ANSWER }],
          stop_reason: 'end_turn',
          stop_sequence: null,
          usage: { input_tokens: 5, output_tokens: 5 },
        });
      }
      const typed = (type: string, rest: object) => [type, { type, ...rest }] as const;
      return events([
        typed('message_start', {
          message: { ...message, content: [], usage: { input_tokens: 5, output_tokens: 0 } },
        }),
        typed('content_block_start', { index: 0, content_block: { type: 'text', text: '' } }),
        ...Array.from({ length: 12 }, () =>
          typed('content_block_delta', { index: 0, delta: { type: 'text_delta', text: ANSWER } }),
        ),
        typed('content_block_stop', { index: 0 }),
        typed('message_delta', { delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 5 } }),
        typed('message_stop', {}),
      ]);
    }
    const base = { id: 'c1', created: 1, model };
    if (stream !== true) {
      return json({
        ...base,
        object: 'chat.completion',
        choices: [
          { index: 0, finish_reason: 'stop', message: { role: 'assistant', content: ANSWER } },
        ],
        usage: { prompt_tokens: 5, completion_tokens: 5, total_tokens: 10 },
      });
    }
    const chunk = (delta: object, finish: string | null) => ({
      ...base,
      object: 'chat.completion.chunk',
      choices: [{ index: 0, delta, finish_reason: finish }],
    });
    return events([
      ...Array.from(
        { length: 12 },
        () => [undefined, chunk({ role: 'assistant', content: ANSWER }, null)] as const,
      ),
      [undefined, chunk({}, 'stop')],
      [undefined, '[DONE]'],
    ]);
  };
  return http.createServer((req, res) => {
    answer(req, res).catch(() => res.destroy());
  });
}

export interface HookCall {
  readonly hook: string;
  readonly ms: number;
}

export interface Rig {
  readonly url: string;
  readonly masterKey: string;
  readonly allowedRoutes: readonly string[];
  /** What the provider got, and what LiteLLM asked the service, since the last `reset`. */
  readonly providerCalls: ProviderCall[];
  readonly hookCalls: HookCall[];
  /** Answers of the next calls to `/v1/messages`, in order; then the usual one again. */
  readonly scripted: MessageAnswer[];
  reset(): void;
  setFault(at: FaultAt): Promise<void>;
  stop(): Promise<void>;
}

export interface RigOptions {
  /** Model names of the gateway; all go to the stub provider. */
  readonly chatModels: readonly string[];
  readonly embeddingModel: string;
  readonly serviceKey: string;
  readonly service: http.Server;
}

export async function startRig(options: RigOptions): Promise<Rig> {
  const providerCalls: ProviderCall[] = [];
  const hookCalls: HookCall[] = [];
  const scripted: MessageAnswer[] = [];
  let at: FaultAt = { fault: 'none' };

  const front = http.createServer((req, res) => {
    const hook = (req.url ?? '').split('/')[1] ?? '';
    const fault = at.hook === undefined || at.hook === hook ? at.fault : 'none';
    const started = performance.now();
    res.on('finish', () => hookCalls.push({ hook, ms: performance.now() - started }));
    if (fault === 'none') return void options.service.emit('request', req, res);
    if (fault === 'wrong_key') {
      // The service's own refusal, as after a rotation that LiteLLM has not read.
      req.headers['x-api-key'] = 'another-key';
      return void options.service.emit('request', req, res);
    }
    req.resume();
    if (fault === 'slow') {
      setTimeout(() => res.end('{"action":"NONE"}'), 5_000).unref();
      return;
    }
    res.writeHead(fault === 'http_500' ? 500 : 200, { 'content-type': 'application/json' });
    res.end(fault === 'http_500' ? '{}' : 'not json');
  });
  const model = provider(providerCalls, scripted);
  const frontPort = await listen(front);
  const modelPort = await listen(model);

  const name = `provex-interceptor-it-${crypto.randomBytes(4).toString('hex')}`;
  const masterKey = `sk-it-${crypto.randomBytes(16).toString('hex')}`;
  const dbPassword = crypto.randomBytes(16).toString('hex');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `${name}-`));
  const images = loadCompose().services;

  const stop = async (): Promise<void> => {
    spawnSync('docker', ['rm', '-f', '-v', name, `${name}-db`]);
    spawnSync('docker', ['network', 'rm', name]);
    fs.rmSync(dir, { recursive: true, force: true });
    for (const server of [front, model]) {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  };

  try {
    const settings = gatewaySettings(readDeployFile('litellm/config.ctmpl'));
    const provided = `http://${HOST}:${String(modelPort)}`;
    const config = {
      model_list: [
        ...options.chatModels.map((m) => ({
          model_name: m,
          litellm_params: {
            model: 'anthropic/claude-haiku-4-5-20251001',
            api_key: 'stub',
            api_base: provided,
          },
          model_info: { provider_type: 'api' },
        })),
        {
          model_name: options.embeddingModel,
          litellm_params: { model: 'openai/stub', api_key: 'stub', api_base: `${provided}/v1` },
          model_info: { mode: 'embedding', provider_type: 'api' },
        },
      ],
      general_settings: {
        ...settings.general_settings,
        master_key: masterKey,
        database_url: 'os.environ/DATABASE_URL',
      },
      guardrails: settings.guardrails.map(({ guardrail_name, litellm_params }) => ({
        guardrail_name,
        litellm_params: {
          ...litellm_params,
          api_key: options.serviceKey,
          api_base: String(litellm_params.api_base).replace(
            'sdlc-interceptor:8080',
            `${HOST}:${String(frontPort)}`,
          ),
        },
      })),
    };
    // JSON is YAML. Throw-away keys only.
    const file = path.join(dir, 'config.yaml');
    fs.writeFileSync(file, JSON.stringify(config));
    fs.chmodSync(dir, 0o755);

    docker('network', 'create', name);
    docker(
      ...['run', '-d', '--name', `${name}-db`, '--network', name, '--network-alias', 'db'],
      ...['-e', `POSTGRES_PASSWORD=${dbPassword}`, images.postgres!.image!],
    );
    const dbUrl = `postgresql://postgres:${dbPassword}@db:5432/postgres`;
    const deadline = Date.now() + START_MS;
    const until = async (what: string, ready: () => Promise<boolean> | boolean) => {
      while (!(await ready())) {
        if (Date.now() > deadline) throw new Error(`${what} did not become ready`);
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
    };
    await until(
      'PostgreSQL',
      () =>
        spawnSync('docker', ['exec', `${name}-db`, 'pg_isready', '-q', '-h', '127.0.0.1'])
          .status === 0,
    );
    docker(
      ...['run', '-d', '--name', name, '--network', name],
      ...['--add-host', `${HOST}:host-gateway`, '-p', '127.0.0.1::4000'],
      ...['-e', `DATABASE_URL=${dbUrl}`, '-e', 'STORE_MODEL_IN_DB=False'],
      ...['-v', `${file}:/app/config.yaml:ro`, images.litellm!.image!],
      ...['--config', '/app/config.yaml', '--port', '4000', '--telemetry', 'False'],
    );
    const port = docker('port', name, '4000/tcp').split('\n')[0]!.split(':').pop()!;
    const url = `http://127.0.0.1:${port}`;
    await until('LiteLLM', () =>
      fetch(`${url}/health/liveliness`).then(
        (r) => r.ok,
        () => false,
      ),
    );

    return {
      url,
      masterKey,
      allowedRoutes: settings.general_settings.allowed_routes,
      providerCalls,
      hookCalls,
      scripted,
      reset: () => {
        providerCalls.length = 0;
        hookCalls.length = 0;
      },
      setFault: async (next) => {
        if (next.fault === 'stopped' && front.listening) {
          front.closeAllConnections();
          await new Promise((resolve) => front.close(resolve));
        }
        if (next.fault !== 'stopped' && !front.listening) await listen(front, frontPort);
        at = next;
      },
      stop,
    };
  } catch (error) {
    const logs = spawnSync('docker', ['logs', '--tail', '40', name], { encoding: 'utf8' });
    await stop();
    throw new Error(`LiteLLM did not start: ${logs.stdout}${logs.stderr}`, { cause: error });
  }
}
