// The LiteLLM stack of the spike and the Rust driver: start, keys, stored costs, stop.
import { execFile, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { PORTS } from './servers.js';
import type { SpendRow } from './types.js';

const run = promisify(execFile);
const here = fileURLToPath(new URL('..', import.meta.url));
const engine = fileURLToPath(new URL('../../../../engine', import.meta.url));

export const SPIKE_DIR = here;
const MODELS = ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5'];

/** What one step of the fix ladder (plan, section 7) changes; see README.md. */
export interface Variant {
  readonly configC?: string;
  readonly image?: string;
  /** The recorder places BP4 by hand. */
  readonly moveBreakpoint?: boolean;
}

export const VARIANTS: Readonly<Record<string, Variant>> = {
  base: {},
  'step1-config': { configC: 'config-c-tool-results.yaml' },
  'step2-breakpoint': { moveBreakpoint: true },
  // The newest stable release on 2027-01-01.
  'step3-newest': {
    image:
      'ghcr.io/berriai/litellm:v1.116.0@sha256:3da50b8ad7c69c7188b1da1bde3c42f0b60d87abdf4d931a374e916dfc041c31',
  },
};

export interface StackOptions {
  /** Base URL of the provider, as the containers see it. */
  readonly upstream: string;
  readonly providerKey: string;
  readonly variant: Variant;
}

export class Stack {
  readonly #env: NodeJS.ProcessEnv;
  readonly #masterKey: string;

  constructor(options: StackOptions) {
    this.#masterKey = `sk-${randomBytes(24).toString('hex')}`;
    this.#env = {
      ...process.env,
      SPIKE_MASTER_KEY: this.#masterKey,
      SPIKE_PROVIDER_KEY: options.providerKey,
      SPIKE_UPSTREAM: options.upstream,
      ...(options.variant.configC ? { SPIKE_CONFIG_C: options.variant.configC } : {}),
      ...(options.variant.image ? { SPIKE_LITELLM_IMAGE: options.variant.image } : {}),
    };
  }

  /** Detached: Ctrl-C must not stop the command that removes the containers. */
  #compose(...args: string[]): Promise<void> {
    return new Promise((resolve, reject) => {
      const child = spawn('docker', ['compose', '--progress', 'quiet', ...args], {
        cwd: here,
        env: this.#env,
        stdio: ['ignore', 'ignore', 'inherit'],
        detached: true,
      });
      child.once('error', reject);
      child.once('exit', (code) =>
        code === 0
          ? resolve()
          : reject(new Error(`docker compose ${args[0]} ended with ${String(code)}`)),
      );
    });
  }

  up(): Promise<void> {
    return this.#compose('up', '--detach', '--wait', '--force-recreate', '--quiet-pull');
  }

  /** Removes this project's containers and network; it has no named volume. */
  down(): Promise<void> {
    return this.#compose('down', '--volumes', '--timeout', '5');
  }

  /** A virtual key for the three models only. `budget` is in USD. */
  async createKey(budget: number): Promise<string> {
    const answer = await fetch(`http://127.0.0.1:${PORTS.b}/key/generate`, {
      method: 'POST',
      headers: { authorization: `Bearer ${this.#masterKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({ max_budget: budget, models: MODELS }),
    });
    const { key } = (await answer.json()) as { key?: unknown };
    if (!answer.ok || typeof key !== 'string') {
      throw new Error(`LiteLLM made no key: HTTP ${answer.status}`);
    }
    return key;
  }

  async #query(sql: string): Promise<string[][]> {
    const psql = ['psql', '-U', 'litellm', '-d', 'litellm', '-At', '-F', '\t', '-c', sql];
    const { stdout } = await run('docker', ['compose', 'exec', '-T', 'postgres', ...psql], {
      cwd: here,
      env: this.#env,
    });
    return stdout
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => line.split('\t'));
  }

  /** The stored cost of each message. LiteLLM writes them some seconds after the answer. */
  async spend(messageIds: readonly string[]): Promise<SpendRow[]> {
    const wanted = new Set(messageIds);
    let rows: SpendRow[] = [];
    for (let tries = 0; tries < 45 && wanted.size > 0; tries += 1) {
      // A failed query must not cost the caller the rest of a paid run: T6 then has no answer.
      const stored = await this.#query(
        'select request_id, round(spend * 1e12)::bigint from "LiteLLM_SpendLogs"',
      ).catch(() => []);
      rows = stored
        .map(([id = '', value]) => ({ message_id: id, spend_pusd: Number(value) }))
        .filter((row) => wanted.has(row.message_id));
      if (rows.length >= wanted.size) break;
      await sleep(2000);
    }
    return rows;
  }

  /** Waits until LiteLLM has charged something to a key with this budget. */
  async waitForCharge(budget: number): Promise<void> {
    for (let tries = 0; tries < 60; tries += 1) {
      const [row] = await this.#query(
        `select count(*) from "LiteLLM_VerificationToken" where max_budget = ${budget} and spend > max_budget`,
      );
      if (row?.[0] !== '0') return;
      await sleep(2000);
    }
    throw new Error('LiteLLM did not charge the key in time');
  }
}

/** Builds the driver and returns its path, wherever cargo's target folder is. */
export async function buildDriver(): Promise<string> {
  const { stdout } = await run(
    'cargo',
    [
      ...['build', '--quiet', '--locked', '--message-format=json'],
      ...['-p', 'aegis-provider', '--example', 'litellm_cache'],
    ],
    { cwd: engine, maxBuffer: 64 * 1024 * 1024 },
  );
  for (const line of stdout.split('\n').filter((text) => text.startsWith('{'))) {
    const message = JSON.parse(line) as { target?: { name?: string }; executable?: unknown };
    if (message.target?.name === 'litellm_cache' && typeof message.executable === 'string') {
      return message.executable;
    }
  }
  throw new Error('cargo did not say where the driver is');
}

export interface DriverRun {
  /** From `buildDriver`. */
  readonly executable: string;
  readonly output: string;
  readonly branches: readonly string[];
  readonly scenarios: readonly string[];
  readonly directKey: string;
  readonly gatewayKey: string;
  /** Ends the driver, and with it the spending. */
  readonly signal: AbortSignal;
}

/** Runs the driver to its end. It prints progress only. */
export function runDriver(options: DriverRun): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      options.executable,
      [
        `http://127.0.0.1:${PORTS.recorder}`,
        options.output,
        options.branches.join(','),
        ...options.scenarios,
      ],
      {
        env: { SPIKE_KEY_A: options.directKey, SPIKE_KEY_GATEWAY: options.gatewayKey },
        stdio: ['ignore', 'inherit', 'inherit'],
        signal: options.signal,
      },
    );
    child.once('error', reject);
    child.once('exit', (code, signal) =>
      code === 0 ? resolve() : reject(new Error(`the driver ended with ${String(code ?? signal)}`)),
    );
  });
}
