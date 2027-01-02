// The stage of `pnpm test:engine-run` (#120, ADR-C05): the workflow up to G4 on PostgreSQL, a Git host
// on this machine, the scripted model gateway in a container, and the real `Runner` with the real
// engine image on Docker. Only two things are not as in production: the runner is this process, so
// it reaches the engine through a relay container, and the scripted gateway applies no interceptor
// (`pnpm test:interceptor` has the real one).
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { LiteLLMKeySpendReader } from '@provex/adapter-model-litellm';
import { Redacted } from '@provex/secrets';

import {
  DockerClient,
  EngineAdapter,
  LABELS,
  Runner,
  runnerSettingsFromEnv,
  type ProvisionResult,
  type RunnerDeps,
} from '../../../apps/runner/src/index.js';
import type { Intent } from '../../../packages/core/src/db/schema.js';
import { builtInChain } from '../../../packages/core/src/interceptors/index.js';
import { startRun } from '../../../packages/core/src/workflow/run-lifecycle.js';
import { repoRoot } from '../../workspace/helpers';
import { FakeTransit } from '../../run-contract/helpers.js';
import { StubGitHost } from '../../runner/stub-git.js';
import { here as agentTests, NODE_IMAGE } from '../agent/helpers';
import { seedAgent, type SeededAgent } from '../agent-seed.js';
import { createTestDatabase, type TestDatabase } from '../db/helpers.js';
import { MemoryEvidenceStore } from '../db/memory-evidence-store.js';
import { AGENTS_MD, approve, decideAt, harness, sha256, type Harness } from '../g4-harness.js';
import { docker, dockerSocket, quietly } from '../runner/live-helpers';

export const HAIKU = 'jp.anthropic.claude-haiku-5-5';
export const SONNET = 'jp.anthropic.claude-sonnet-5-5';
const SPEC_PATH = 'docs/specs/cart.md';
const FIXTURE = 'engine/tests/fixtures/rust';
const hex = (bytes: number) => crypto.randomBytes(bytes).toString('hex');

export interface Turn {
  readonly content?: readonly object[];
  readonly usage?: { readonly input_tokens: number; readonly output_tokens: number };
  /** The model never answers. */
  readonly hang?: true;
}

/** A tool call of the model. */
export const call = (name: string, input: object): Turn => ({
  content: [{ type: 'tool_use', id: `t${hex(4)}`, name, input }],
});
export const say = (text: string): Turn => ({ content: [{ type: 'text', text }] });
export const createTest = (body: string): Turn =>
  call('create_file', { file: 'tests/fourth_item.rs', content: body });
export const runTest = (test: string): Turn => call('run_tests', { test });

export interface StagedRun {
  readonly intent: Intent;
  readonly runId: string;
  readonly virtualKey: string;
  readonly runner: Runner;
  readonly evidence: MemoryEvidenceStore;
  /** Codes the engine adapter reported. */
  readonly problems: string[];
  provision(): Promise<Extract<ProvisionResult, { ok: true }>>;
  /** The bodies of the calls of the Core model. */
  calls(): Promise<{ messages: { role: string; content: unknown }[] }[]>;
}

export interface RunOptions {
  /** The turns of the model; a function gets the run's ID. */
  readonly turns: readonly Turn[] | ((runId: string) => readonly Turn[]);
  readonly summary?: string;
  /** Extra project configuration under `run:`. */
  readonly run?: readonly string[];
}

export class Stage {
  readonly suffix = hex(4);
  readonly instance = `c05-run-${this.suffix}`;
  readonly gitToken = `ghs_canary${hex(16)}`;
  readonly revokedTokens: string[] = [];
  readonly #gateway = `sdlc-c05-gateway-${this.suffix}`;
  readonly #adminKey = hex(16);
  readonly #relays: string[] = [];
  readonly #transit = new FakeTransit();
  readonly #workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'provex-engine-run-'));
  #gatewayUrl = '';
  #agent!: SeededAgent;
  #spec = '';
  db!: TestDatabase;
  t!: Harness;
  git!: StubGitHost;
  docker!: DockerClient;
  image!: string;

  static async open(spec: string): Promise<Stage> {
    const stage = new Stage();
    try {
      await stage.#open(spec);
    } catch (error) {
      await stage.close();
      throw error;
    }
    return stage;
  }

  async #open(spec: string): Promise<void> {
    this.#spec = spec;
    this.image =
      process.env.SDLC_ENGINE_IMAGE ??
      execFileSync(path.join(repoRoot(), 'engine/scripts/build-engine-image.sh'), {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'inherit'],
      }).trim();
    this.docker = new DockerClient({ socketPath: dockerSocket(), timeoutMs: 120_000 });
    this.git = await StubGitHost.start(this.gitToken);
    this.db = await createTestDatabase();
    this.t = await harness(this.db);

    const gateway = path.join(repoRoot(), 'platform/tests/integration/engine-run/gateway.mjs');
    this.#node(this.#gateway, gateway, '4000', { STUB_ADMIN_KEY: this.#adminKey });
    this.#gatewayUrl = `http://127.0.0.1:${this.#port(this.#gateway, '4000')}`;

    const [ref = '', digest = ''] = this.image.split('@');
    this.#agent = await seedAgent(this.t.f.scope, this.t.f.users.a, {
      model: SONNET,
      instructionsSha256: sha256(AGENTS_MD),
      tools: ['file_editor', 'terminal'],
      adapter: 'provex-engine',
      runtimeImage: { ref, digest },
    });
    const { first } = this.git.createRepo('acme/shop', this.#files());
    Object.assign(this.t.world, {
      base: first,
      models: [HAIKU, SONNET],
      paths: ['AGENTS.md', ...Object.keys(this.#files())],
    });
  }

  /** The Rust fixture of the engine, with a bug: a cart takes a fourth item. */
  #files(): Record<string, string> {
    const read = (name: string) => fs.readFileSync(path.join(repoRoot(), FIXTURE, name), 'utf8');
    const lib = read('src/lib.rs').replace('len() >= MAX_ITEMS', 'len() > MAX_ITEMS');
    return {
      'AGENTS.md': AGENTS_MD,
      '.gitignore': 'target/\nlcov.info\n',
      'Cargo.toml': read('Cargo.toml'),
      'Cargo.lock': read('Cargo.lock'),
      'src/lib.rs': lib,
      [SPEC_PATH]: this.#spec,
    };
  }

  #node(name: string, script: string, port: string, env: Record<string, string>): void {
    const vars = Object.entries(env).flatMap(([key, value]) => ['-e', `${key}=${value}`]);
    const box = ['--read-only', '--cap-drop', 'ALL', '--user', '1000:1000'];
    const mount = ['-v', `${script}:/stub.mjs:ro`];
    const args = ['--name', name, '-p', `127.0.0.1::${port}`, ...box, ...vars, ...mount];
    docker('run', '-d', ...args, NODE_IMAGE, 'node', '/stub.mjs');
  }

  #port(name: string, port: string): string {
    return docker('port', name, `${port}/tcp`).split('\n')[0]!.split(':').pop()!;
  }

  async #admin(method: string, route: string, body: object): Promise<unknown> {
    const response = await fetch(`${this.#gatewayUrl}${route}`, {
      method,
      headers: { 'x-admin-key': this.#adminKey },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`gateway: ${String(response.status)}`);
    return response.json();
  }

  revokeKey(key: string): Promise<unknown> {
    return this.#admin('DELETE', '/test/keys', { key });
  }

  /** An intent decided up to G4, with its signed contract, and a runner for it. */
  async newRun(options: RunOptions): Promise<StagedRun> {
    const { t } = this;
    const { scope, registry, users } = t.f;
    // The engine checks the validity of the contract with its own clock.
    t.setClock(new Date());
    const config = [`agent_key: ${this.#agent.key}`, ...(options.run ?? [])];
    await t.setConfig(`run:\n${config.map((line) => `  ${line}\n`).join('')}`);
    const intent = await t.f.newIntent({ riskTier: 'medium' });
    await t.settle(intent);
    await decideAt(t, intent, 'G1', 'a');
    await registry.linkSpec(scope, intent.id, {
      path: SPEC_PATH,
      commitSha: t.world.base,
      contentSha256: sha256(this.#spec),
      structure: 'manual_heading',
      acceptanceCriteria: 1,
      actorType: 'human',
      actorId: users.a,
    });
    await registry.submitPlan(scope, intent.id, {
      plannedFiles: ['src/lib.rs', 'tests/*.rs'],
      summary: options.summary ?? 'Compare with >= in add.',
      planSha256: sha256(intent.id),
      actorType: 'human',
      actorId: users.a,
    });
    await t.settle(intent);
    await decideAt(t, intent, 'G2', 'a');
    await approve(t, intent, 'G3', 'b');
    const step = await t.settleRuns(intent);
    if (step.outcome !== 'run_prepare') throw new Error(`not at G4: ${JSON.stringify(step)}`);
    const started = await startRun(
      scope,
      { ...t.runDeps, signer: this.#transit, egressAllowlist: ['litellm:4000'] },
      intent.id,
    );
    if (!started.ok) throw new Error(`not started: ${started.reason}`);
    const { runId } = started.run;
    this.revokedTokens.length = 0;
    const { turns } = options;
    const virtualKey = `sk-canary-${hex(16)}`;
    await this.#admin('POST', '/test/keys', {
      key: virtualKey,
      model: SONNET,
      turns: typeof turns === 'function' ? turns(runId) : turns,
    });
    return this.#staged(intent, runId, virtualKey);
  }

  /** A runner of this instance; each run has its own relay, which stands in for its container. */
  async newRunner(runId: string, evidence: MemoryEvidenceStore, problems: string[] = []) {
    const relay = `sdlc-c05-relay-${runId.slice(0, 8)}`;
    if (!this.#relays.includes(relay)) {
      this.#relays.push(relay);
      const script = path.join(agentTests, 'relay.mjs');
      this.#node(relay, script, '8000', { TARGET_HOST: `sdlc-sandbox-${runId}` });
    }
    const url = `http://127.0.0.1:${this.#port(relay, '8000')}`;
    const key = Buffer.from(await this.#transit.publicKey(1)).toString('base64');
    const settings = runnerSettingsFromEnv({
      SDLC_RUNNER_DOCKER_SOCKET: dockerSocket(),
      SDLC_RUNNER_INSTANCE: this.instance,
      SDLC_RUNNER_EGRESS_SERVICES: `litellm=${this.#gateway}:4000`,
      SDLC_RUNNER_SELF_CONTAINER: relay,
      SDLC_RUNNER_GIT_BASE_URL: this.git.origin,
      SDLC_RUNNER_GIT_ALLOW_PLAINTEXT: '1',
      SDLC_RUNNER_WORK_DIR: this.#workDir,
      SDLC_RUNNER_AGENT_POLL_MS: '250',
      SDLC_RUNNER_CONTRACT_VERIFIERS: `1:${key}`,
      SDLC_RUNNER_GITLEAKS_PATH: process.env.SDLC_RUNNER_GITLEAKS_PATH ?? '',
    });
    const db = this.db.app as unknown as RunnerDeps['db'];
    const spend = new LiteLLMKeySpendReader({ baseUrl: this.#gatewayUrl });
    const runner = new Runner(
      {
        db,
        docker: this.docker,
        settings,
        verifier: this.#transit,
        unwrapper: { unwrap: () => Promise.resolve({ token: new Redacted(this.gitToken) }) },
        tokenRevoker: {
          revokeShortLivedToken: (token) => {
            this.revokedTokens.push(token.reveal());
            return Promise.resolve();
          },
        },
        interceptors: builtInChain(),
      },
      {},
      {
        adapters: {
          'provex-engine': new EngineAdapter({
            db,
            docker: this.docker,
            settings,
            onProblem: (code) => problems.push(code),
          }),
        },
        agentUrl: () => url,
        diffEvidence: evidence,
        keyRevoked: (k) => spend.keyRevoked(k),
      },
    );
    return { runner, settings, url };
  }

  async #staged(intent: Intent, runId: string, virtualKey: string): Promise<StagedRun> {
    const evidence = new MemoryEvidenceStore();
    const problems: string[] = [];
    const { runner } = await this.newRunner(runId, evidence, problems);
    const provision = async () => {
      const row = (await this.t.f.scope.runContracts.getByRunId(runId))!;
      const result = await runner.provision({
        envelope: { contract: row.contract_json, signature: row.signature },
        wrappedGitToken: new Redacted('wrapped'),
      });
      if (!result.ok) throw new Error(`not provisioned: ${result.reason}`);
      return result;
    };
    return {
      intent,
      runId,
      virtualKey,
      runner,
      evidence,
      problems,
      provision,
      calls: async () => {
        const calls = await this.#admin('POST', '/test/calls', { key: virtualKey });
        return (calls as { model: string; messages: [] }[]).filter((c) => c.model === SONNET);
      },
    };
  }

  /** What Docker still holds of the runs of this stage. */
  async left(): Promise<unknown[]> {
    const labels = { [LABELS.instance]: this.instance };
    return [
      ...(await this.docker.containerList(labels)),
      ...(await this.docker.networkList(labels)),
      ...(await this.docker.volumeList(labels)),
    ];
  }

  /** The names of the running containers of the runs. */
  running(): string[] {
    const filter = `label=${LABELS.instance}=${this.instance}`;
    const names = docker('ps', '--filter', filter, '--format', '{{.Names}}');
    return names === '' ? [] : names.split('\n');
  }

  async close(): Promise<void> {
    const filter = `label=${LABELS.instance}=${this.instance}`;
    const ids = (...args: string[]) => docker(...args, '-q', '--filter', filter).split('\n');
    quietly('rm', '-f', '-v', this.#gateway, ...this.#relays, ...ids('ps', '-a').filter(Boolean));
    for (const id of ids('network', 'ls').filter(Boolean)) quietly('network', 'rm', id);
    for (const id of ids('volume', 'ls').filter(Boolean)) quietly('volume', 'rm', id);
    fs.rmSync(this.#workDir, { recursive: true, force: true });
    await this.git?.stop();
    await this.t?.f.close();
    await this.db?.drop();
  }
}
