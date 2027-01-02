// #120: the parts around the engine adapter: settings, the sandbox profile, the interceptor chain,
// the texts of the task, and that the rest of the runner does not know the engine (ADR-C05).
import fs from 'node:fs';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  chainApplied,
  createSandbox,
  DockerClient,
  engineProfile,
  engineTask,
  teardownSandbox,
  type AppliedInterceptor,
} from '../../apps/runner/src/index.js';
import { repoRoot } from '../workspace/helpers.js';
import { RUN_ID, settings, TENANT_ID } from './helpers.js';
import { ENGINE_IMAGE } from './step-helpers.js';
import { StubDocker } from './stub-docker.js';

const KEY = `${'A'.repeat(43)}=`;

describe('SDLC_RUNNER_CONTRACT_VERIFIERS', () => {
  const read = (value: string) =>
    settings({ SDLC_RUNNER_CONTRACT_VERIFIERS: value }).contractPublicKeys;

  it('is a list by version', () => {
    expect(read('')).toEqual([]);
    expect(read(`12:${KEY}, 2:${KEY}`)).toEqual([
      { version: 2, key: KEY },
      { version: 12, key: KEY },
    ]);
  });

  it.each(['1', `0:${KEY}`, `1:${KEY},1:${KEY}`, '1:short=', `1:${'A'.repeat(42)}B=`, `${KEY}`])(
    'refuses %s',
    (value) => {
      expect(() => read(value)).toThrow(/SDLC_RUNNER_CONTRACT_VERIFIERS/);
    },
  );
});

describe('the sandbox of an engine run (ADR-C05 D1)', () => {
  let stub: StubDocker;
  beforeEach(async () => {
    stub = await StubDocker.start();
    stub.images.add(ENGINE_IMAGE);
    stub.imageLabels.set(ENGINE_IMAGE, {
      'sdlc.agent.adapter': 'provex-engine',
      'sdlc.agent.version': '0.0.0',
    });
  });
  afterEach(() => stub.stop());

  it('has the two volumes and only the session key, and leaves nothing', async () => {
    const docker = new DockerClient({ socketPath: stub.socketPath });
    const sandbox = await createSandbox(docker, settings(), {
      runId: RUN_ID,
      tenantId: TENANT_ID,
      image: ENGINE_IMAGE,
      adapter: 'provex-engine',
      profile: engineProfile,
      egressAllowlist: ['litellm:4000'],
      workspaceTar: Buffer.from('x'),
    });
    const [container] = [...stub.containers.values()];
    expect(container!.archives).toEqual(['/workspace']);
    expect(container!.spec.Env).toEqual([`SESSION_API_KEY=${sandbox.sessionApiKey}`]);
    expect([...stub.volumes.keys()].sort()).toEqual([
      `sdlc-ws-${RUN_ID}`,
      `sdlc-ws-${RUN_ID}-state`,
    ]);
    expect(engineProfile.changePath).toBe('/state/change');
    await teardownSandbox(docker, RUN_ID);
    expect([stub.containers.size, stub.networks.size, stub.volumes.size]).toEqual([0, 0, 0]);
  });
});

describe('the interceptors the gateway applies (ADR-C05 D9)', () => {
  const applied: AppliedInterceptor = {
    interceptor_key: 'pii-mask',
    interceptor_version: '1.0.0',
    sha256: 'a'.repeat(64),
    hook: 'pre_llm',
    order: 10,
    on_failure: 'fail_closed',
    timeout_ms: 1000,
  };

  it('must be exactly those of the contract', () => {
    expect(chainApplied([applied], [applied])).toBe(true);
    expect(chainApplied([], [applied])).toBe(false);
    for (const change of [
      { interceptor_key: 'other' },
      { interceptor_version: '1.0.1' },
      { sha256: 'b'.repeat(64) },
      { hook: 'post_llm' as const },
      { order: 11 },
      { on_failure: 'fail_open' as const },
      { timeout_ms: 1001 },
    ]) {
      expect(chainApplied([applied], [{ ...applied, ...change }])).toBe(false);
      expect(chainApplied([applied], [applied, { ...applied, ...change }])).toBe(false);
    }
  });
});

describe('the task of the engine (ADR-C05 D4)', () => {
  const spec = {
    path: 'a.md',
    commitSha: 'a'.repeat(40),
    contentSha256: 'b'.repeat(64),
    text: { text: 'Spec', truncated: true },
  };
  const plan = { summary: 'Sum\u0000mary', plannedFiles: ['a'] };

  it('takes the plan file before its summary, and cleans the summary', () => {
    const taskText = { text: 'Task T1', tasks: 1, truncated: false };
    expect(engineTask({ spec, plan: { ...plan, taskText } })).toEqual({
      spec: { text: 'Spec', truncated: true },
      plan: { text: 'Task T1', truncated: false },
      feedback: null,
    });
    expect(engineTask({ spec, plan }).plan).toEqual({ text: 'Sum mary', truncated: false });
    expect(engineTask({ spec, plan: { ...plan, summary: ' ' } }).plan).toBeNull();
  });

  it('gives the request of a reviewer, or one fixed sentence after a failed CI', () => {
    const reviewFeedback = { source: 'review' as const, text: 'Fix it', truncated: false };
    expect(engineTask({ spec, plan, reviewFeedback }).feedback).toEqual({
      text: 'Fix it',
      truncated: false,
    });
    expect(engineTask({ spec, plan, ciFailed: true }).feedback?.text).toMatch(/CI/);
  });
});

it('only the engine folder and the registration know the engine (ADR-C05, #120)', () => {
  const root = path.join(repoRoot(), 'platform/apps/runner/src');
  const known = [
    'agent/profiles.ts', // the registration of its sandbox
    'main.ts', // the registration of its adapter
    'sandbox/lifecycle.ts', // before #120: the image must name its version (ADR-C07 D5)
  ];
  const naming = fs
    .readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts') && !file.startsWith('engine/') && file !== 'index.ts')
    .filter((file) => {
      const code = fs
        .readFileSync(path.join(root, file), 'utf8')
        .replace(/^\s*(\/\/|\*|\/\*).*$/gm, '');
      return /provex-engine|ENGINE_ADAPTER|schema_version === 6|EngineAdapter|engineProfile/.test(
        code,
      );
    });
  expect(naming.sort()).toEqual(known);

  const importing = fs
    .globSync('**/*.ts', { cwd: root, exclude: ['engine/**', 'index.ts'] })
    .filter((file) => /from '[./]+\/engine\//.test(fs.readFileSync(path.join(root, file), 'utf8')));
  expect(importing.sort()).toEqual([
    'agent/profiles.ts',
    'docker/guard-step.ts', // #128: the guard of a step checks its image against the engine's list
    'main.ts',
    'sandbox/lifecycle.ts', // #128: the clean-up removes the steps and volumes of a dead run
  ]);
});

it('no app says that a run is a shadow run: only tests do, before #125 (ADR-C06 D4)', () => {
  const root = path.join(repoRoot(), 'platform/apps');
  const naming = fs
    .globSync('*/src/**/*.ts', { cwd: root })
    .filter((file) => fs.readFileSync(path.join(root, file), 'utf8').includes('shadowRun'));
  // `provisionRun` passes its option on; `main.ts` must never set it.
  expect(naming).toEqual(['runner/src/provision.ts']);
});
