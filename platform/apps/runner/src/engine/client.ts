// The Engine API v1 as the runner calls it (issue #118, ADR-C05 D3, D6): `poll`. Bodies hold client
// data and every call carries the session key: nothing here logs them or puts them in an error.
import {
  ENGINE_API_MAX_BYTES,
  ParseError,
  parsePollResponse,
  type PollResponse,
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

export class EngineClient {
  readonly #options: EngineClientOptions;

  constructor(options: EngineClientOptions) {
    this.#options = options;
  }

  /**
   * Asks for the state, a waiting step and the events after `lastSeq`. `lastSeq` also confirms: the
   * engine counts every event up to it as stored. Throws `EngineSilent`, or `RunEventsRefused` for
   * an answer that is not an Engine API answer.
   */
  async poll(lastSeq: number, timeoutMs: number, signal: AbortSignal): Promise<PollResponse> {
    const limit = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
    const body = await this.#post('/v1/poll', { api_version: 1, last_seq: lastSeq }, limit);
    try {
      return parsePollResponse(body);
    } catch (error) {
      if (error instanceof ParseError) throw new RunEventsRefused('invalid_event');
      throw error;
    }
  }

  async #post(path: string, body: unknown, signal: AbortSignal): Promise<Uint8Array> {
    try {
      const response = await fetch(new URL(path, this.#options.baseUrl), {
        method: 'POST',
        headers: {
          'X-Session-API-Key': this.#options.sessionKey,
          'content-type': 'application/json',
        },
        body: JSON.stringify(body),
        signal,
        redirect: 'error',
      });
      if (response.status !== 200) {
        await response.body?.cancel();
        throw new EngineSilent();
      }
      return await readCapped(response, ENGINE_API_MAX_BYTES.poll_response);
    } catch (error) {
      if (error instanceof RunEventsRefused) throw error;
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
