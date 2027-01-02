// The Engine API v1 as the runner calls it (issues #118 and #120, ADR-C05 D3, D6). Bodies hold client
// data and every call carries the session key: nothing here logs them or puts them in an error.
import {
  ENGINE_API_MAX_BYTES,
  ParseError,
  parsePollResponse,
  parseRunResult,
  type PollResponse,
  type RunResult,
  type StartRequest,
  type StepResult,
  type StopRequest,
} from '@provex/contracts';
import { RunEventsRefused } from '@provex/core';

/** The engine gave no usable answer: no connection, a time-out or an error status. */
export class EngineSilent extends Error {
  override readonly name = 'EngineSilent';
}

export interface EngineClientOptions {
  /** `http://<engine container>:<port>`. */
  readonly baseUrl: string;
  readonly sessionKey: string;
}

/** The engine refused a call (4xx): the same call again does not help. Holds the status only. */
export class EngineRefusedCall extends Error {
  override readonly name = 'EngineRefusedCall';
  constructor(readonly status: number) {
    super('the engine refused the call');
  }
}

export class EngineClient {
  readonly #options: EngineClientOptions;

  constructor(options: EngineClientOptions) {
    this.#options = options;
  }

  /** Hands over the run. The engine takes it once. */
  start(request: StartRequest, timeoutMs: number): Promise<void> {
    return this.#tell('/v1/start', request, AbortSignal.timeout(timeoutMs));
  }

  /**
   * Asks for the state, a waiting step and the events after `lastSeq`. `lastSeq` also confirms: the
   * engine counts every event up to it as stored. Throws `EngineSilent`, or `RunEventsRefused` for
   * an answer that is not an Engine API answer.
   */
  async poll(lastSeq: number, timeoutMs: number, signal: AbortSignal): Promise<PollResponse> {
    const limit = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
    const body = await this.#ask(
      'POST',
      '/v1/poll',
      { api_version: 1, last_seq: lastSeq },
      limit,
      ENGINE_API_MAX_BYTES.poll_response,
    );
    // An error status says nothing of the run; the follower tells how long it lasts.
    if (body === undefined) throw new EngineSilent();
    try {
      return parsePollResponse(body);
    } catch (error) {
      if (error instanceof ParseError) throw new RunEventsRefused('invalid_event');
      throw error;
    }
  }

  /** Sending the same result again is allowed. */
  stepResult(result: StepResult, timeoutMs: number, signal: AbortSignal): Promise<void> {
    const limit = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
    return this.#tell('/v1/step-result', result, limit);
  }

  stop(reason: StopRequest['reason'], timeoutMs: number): Promise<void> {
    return this.#tell('/v1/stop', { api_version: 1, reason }, AbortSignal.timeout(timeoutMs));
  }

  /** The result, or undefined while the engine has none. Throws `EngineSilent`. */
  async result(timeoutMs: number): Promise<RunResult | undefined> {
    const limit = AbortSignal.timeout(timeoutMs);
    const size = ENGINE_API_MAX_BYTES.run_result;
    const body = await this.#ask('GET', '/v1/result', undefined, limit, size);
    try {
      return body && parseRunResult(body);
    } catch (error) {
      // Untrusted and not evidence: an unusable result is no result.
      if (error instanceof ParseError) throw new EngineSilent();
      throw error;
    }
  }

  async #tell(path: string, body: unknown, signal: AbortSignal): Promise<void> {
    const response = await this.#send('POST', path, body, signal);
    await response.body?.cancel().catch(() => undefined);
    if (response.status === 204) return;
    if (response.status >= 400 && response.status < 500) {
      throw new EngineRefusedCall(response.status);
    }
    throw new EngineSilent();
  }

  /** The body of a 200; undefined for a 409. */
  async #ask(
    method: 'GET' | 'POST',
    path: string,
    body: unknown,
    signal: AbortSignal,
    maxBytes: number,
  ): Promise<Uint8Array | undefined> {
    const response = await this.#send(method, path, body, signal);
    try {
      if (response.status === 200) return await readCapped(response, maxBytes);
      await response.body?.cancel();
    } catch (error) {
      if (error instanceof RunEventsRefused) throw error;
      throw new EngineSilent();
    }
    if (response.status === 409) return undefined;
    throw new EngineSilent();
  }

  async #send(
    method: 'GET' | 'POST',
    path: string,
    body: unknown,
    signal: AbortSignal,
  ): Promise<Response> {
    try {
      return await fetch(new URL(path, this.#options.baseUrl), {
        method,
        headers: {
          'X-Session-API-Key': this.#options.sessionKey,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal,
        redirect: 'error',
      });
    } catch {
      // Never the cause: `fetch` errors can name the address and echo the answer.
      throw new EngineSilent();
    }
  }
}

/** Reads the body up to `maxBytes`, so a huge answer never fills the memory of the runner. */
async function readCapped(response: Response, maxBytes: number): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of (response.body ?? []) as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength;
    // Leaving the loop cancels the rest of the body.
    if (size > maxBytes) throw new RunEventsRefused('invalid_event');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
