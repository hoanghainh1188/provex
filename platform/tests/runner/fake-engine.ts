// An engine for the tests of the runner (#120): the whole Engine API v1 behind real HTTP, with a
// script instead of a job. It checks each body with the shared parsers, like the real one.
import http from 'node:http';
import type { AddressInfo } from 'node:net';

import {
  parsePollRequest,
  parseStartRequest,
  parseStepResult,
  parseStopRequest,
  type PollResponse,
  type StartRequest,
  type StepResult,
} from '@provex/contracts';

const json = (value: unknown) => JSON.stringify(value);

export class FakeEngine {
  events: unknown[] = [];
  state: PollResponse['state'] = 'running';
  step: PollResponse['step'] = null;
  progress = { model_calls: 0, tool_calls: 0, gate_steps: 0 };
  result: unknown;
  started: StartRequest | undefined;
  readonly stepResults: StepResult[] = [];
  readonly stops: string[] = [];
  /** Every call that had the key, in order: `start`, `poll 3`, `stop kill`, … */
  readonly calls: string[] = [];
  onStart: (() => void) | undefined;
  onStepResult: ((result: StepResult) => void) | undefined;
  onStop: ((reason: string) => void) | undefined;
  /** Status codes to answer instead, by call (`step-result`), each used once. */
  readonly failures = new Map<string, number[]>();
  readonly #server: http.Server;

  constructor(private readonly key: () => string) {
    this.#server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        if (req.headers['x-session-api-key'] !== this.key()) return void res.writeHead(401).end();
        const call = (req.url ?? '').replace('/v1/', '');
        const failure = this.failures.get(call)?.shift();
        if (failure !== undefined) return void res.writeHead(failure).end();
        this.#answer(call, Buffer.concat(chunks), res);
      });
    });
  }

  async listen(): Promise<string> {
    await new Promise<void>((resolve) => this.#server.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${String((this.#server.address() as AddressInfo).port)}`;
  }

  close(): void {
    this.#server.closeAllConnections();
    this.#server.close();
  }

  /** The last event and everything after it. */
  finish(event: unknown, result?: unknown): void {
    this.events.push(event);
    this.step = null;
    this.state = 'finished';
    this.result = result;
  }

  #answer(call: string, body: Buffer, res: http.ServerResponse): void {
    const done = () => void res.writeHead(204).end();
    if (call === 'start') {
      this.calls.push('start');
      this.started = parseStartRequest(body);
      this.onStart?.();
      return done();
    }
    if (call === 'poll') {
      const { last_seq } = parsePollRequest(body);
      this.calls.push(`poll ${String(last_seq)}`);
      return void res.end(
        json({
          api_version: 1,
          state: this.state,
          progress: this.progress,
          events: this.events.slice(last_seq, last_seq + 100),
          step: this.state === 'running' ? this.step : null,
        }),
      );
    }
    if (call === 'step-result') {
      const result = parseStepResult(body);
      this.calls.push(`step-result ${String(result.step_id)}`);
      this.stepResults.push(result);
      this.step = null;
      this.onStepResult?.(result);
      return done();
    }
    if (call === 'stop') {
      const { reason } = parseStopRequest(body);
      this.calls.push(`stop ${reason}`);
      this.stops.push(reason);
      this.onStop?.(reason);
      return done();
    }
    this.calls.push(call);
    if (this.result === undefined) return void res.writeHead(409).end();
    res.end(json(this.result));
  }
}
