// Running the steps of a ProvEx Engine run against the stub Docker (issue #128, ADR-C05 D2, D8).
import { parseStepResult } from '@provex/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  createStateVolume,
  DockerClient,
  findRunObjects,
  RunnerError,
  stepName,
  StepRunner,
  teardownSandbox,
  type StepResult,
} from '../../apps/runner/src/index.js';
import { RUN_ID, settings, TENANT_ID } from './helpers.js';
import { OTHER_RUN, request, RUST_IMAGE, stepRun } from './step-helpers.js';
import { frame, StubDocker } from './stub-docker.js';

const s = settings();
const NAME = stepName(RUN_ID, 7);

describe('the steps of an engine run (stub Docker)', () => {
  let stub: StubDocker;
  let docker: DockerClient;

  beforeAll(async () => {
    stub = await StubDocker.start();
    docker = new DockerClient({ socketPath: stub.socketPath, timeoutMs: 5000 });
  });
  afterAll(() => stub.stop());
  beforeEach(() => {
    stub.calls.length = 0;
    stub.failures.clear();
    stub.containers.clear();
    stub.networks.clear();
    stub.volumes.clear();
    stub.images.clear();
    stub.exitCodes.length = 0;
    stub.log = undefined;
    stub.hang = false;
    stub.oomKilled = false;
    stub.onCall = undefined;
    stub.slowRemovalMs = 0;
    stub.silent = undefined;
    stub.createDelayMs = 0;
    stub.images.add(RUST_IMAGE);
  });

  const runner = () => new StepRunner(docker, s, stepRun);
  const until = async (ready: () => boolean) => {
    while (!ready()) await new Promise((resolve) => setTimeout(resolve, 5));
  };
  const running = () => [...stub.containers.values()].some((c) => c.running);
  /** Every result must be a document the engine accepts. */
  const valid = (result: StepResult) => parseStepResult(JSON.stringify(result));

  it('runs one command and gives back its exit code and output', async () => {
    stub.exitCodes.push(101);
    stub.log = Buffer.concat([frame('running 3 tests\n'), frame('error\n', 2)]);
    const result = await runner().run(request());
    expect(valid(result)).toEqual({
      api_version: 1,
      step_id: 7,
      ended: 'exited',
      exit_code: 101,
      output: 'running 3 tests\nerror\n',
      output_truncated: false,
    });
    expect(stub.trace).toEqual([
      `GET /images/${RUST_IMAGE}/json`,
      'POST /containers/create',
      `POST /containers/${NAME}/start`,
      `POST /containers/${NAME}/wait`,
      `GET /containers/${NAME}/json`,
      `GET /containers/${NAME}/logs`,
      `DELETE /containers/${NAME}`,
    ]);
    expect(stub.calls.at(-1)?.query).toEqual({ force: 'true', v: 'true' });
    expect(stub.containers.size).toBe(0);
  });

  it('ends a step at its time limit and keeps its output', async () => {
    stub.hang = true;
    stub.log = frame('waiting for a lock\n');
    const result = await runner().run(request({ timeout_s: 1 }));
    expect(valid(result)).toMatchObject({
      ended: 'timed_out',
      exit_code: null,
      output: 'waiting for a lock\n',
    });
    expect(stub.trace).toContain(`POST /containers/${NAME}/kill`);
    expect(stub.containers.size).toBe(0);
  });

  it('marks a cut output', async () => {
    stub.log = Buffer.concat([frame('first\n'), frame('x'.repeat(4_194_304))]);
    const result = valid(await runner().run(request()));
    expect(result.output_truncated).toBe(true);
    expect(result.output).toHaveLength(4_194_304);
    expect(result.output.startsWith('x')).toBe(true);
  });

  // 0: a worker was killed, and its parent ended as if nothing had happened.
  it.each([137, 0])('says when the memory ran out (exit code %i)', async (exitCode) => {
    stub.exitCodes.push(exitCode);
    stub.oomKilled = true;
    expect(valid(await runner().run(request()))).toMatchObject({
      ended: 'out_of_memory',
      exit_code: null,
    });
  });

  it.each([
    ['another image', { image: `sha256:${'f'.repeat(64)}` }],
    ['an unknown cache', { caches: ['npm'] }],
    ['a secret in the environment', { env: [{ name: 'LITELLM_API_KEY', value: 'x' }] }],
    ['a fetch on the work tree', { kind: 'fetch' as const }],
  ])('refuses %s before Docker hears of it', async (_name, change) => {
    const result = await runner().run(request(change));
    expect(valid(result)).toMatchObject({ ended: 'refused', exit_code: null, output: '' });
    expect(stub.trace).toEqual([]);
  });

  it.each([/^POST \/images\/create$/, /^POST \/containers\/create$/, /\/start$/])(
    'a failure at %s is a step that never started',
    async (step) => {
      stub.images.clear();
      stub.failures.set(step, 500);
      expect(valid(await runner().run(request()))).toMatchObject({ ended: 'never_started' });
      expect(stub.containers.size).toBe(0);
    },
  );

  it('reports a Docker error after the start as an error, not as a result', async () => {
    stub.failures.set(/\/logs$/, 500);
    await expect(runner().run(request())).rejects.toBeInstanceOf(RunnerError);
    expect(stub.containers.size).toBe(0);
  });

  it('runs one step at a time', async () => {
    stub.hang = true;
    const steps = runner();
    const first = steps.run(request());
    await until(running);
    expect(await steps.run(request({ step_id: 8 }))).toMatchObject({
      step_id: 8,
      ended: 'refused',
    });
    expect(stub.containers.size).toBe(1);
    await steps.stop();
    await first;
  });

  it('starts no second container while an old one could not be removed', async () => {
    const steps = runner();
    stub.failures.set(/^DELETE \/containers\//, 500);
    expect(await steps.run(request())).toMatchObject({ ended: 'exited' });
    expect(await steps.run(request({ step_id: 8 }))).toMatchObject({ ended: 'never_started' });
    expect(stub.containers.size).toBe(1);
    stub.failures.clear();
    expect(await steps.run(request({ step_id: 9 }))).toMatchObject({ ended: 'exited' });
    expect(stub.containers.size).toBe(0);
  });

  it('stop removes the running step, and no later step starts', async () => {
    stub.hang = true;
    const steps = runner();
    const step = steps.run(request());
    await until(running);
    await steps.stop();
    expect(stub.containers.size).toBe(0);
    expect(valid(await step)).toMatchObject({ ended: 'cancelled', exit_code: null });
    expect(await steps.run(request({ step_id: 8 }))).toMatchObject({ ended: 'cancelled' });
    expect(stub.trace.filter((call) => call === 'POST /containers/create')).toHaveLength(1);
  });

  it.each(['POST /images/create', 'POST /containers/create'])(
    'a stop during %s leaves no container',
    async (call) => {
      stub.images.clear();
      const steps = runner();
      let stopping: Promise<void> | undefined;
      stub.onCall = ({ method, path }) => {
        if (`${method} ${path}` === call) stopping ??= steps.stop();
      };
      const step = await steps.run(request());
      expect(stopping).toBeDefined();
      await stopping;
      expect(step).toMatchObject({ ended: 'cancelled' });
      expect(stub.containers.size).toBe(0);
    },
  );

  it('a stop during the normal removal of a step waits for it', async () => {
    stub.slowRemovalMs = 100;
    const steps = runner();
    let stopping: Promise<void> | undefined;
    stub.onCall = ({ method }) => {
      if (method === 'DELETE') stopping ??= steps.stop();
    };
    await steps.run(request());
    await expect(stopping).resolves.toBeUndefined();
    expect(stub.containers.size).toBe(0);
  });

  it('removes a container that Docker creates after the client gave up', async () => {
    const impatient = new DockerClient({ socketPath: stub.socketPath, timeoutMs: 5000 });
    const steps = new StepRunner(impatient, s, stepRun, { createTimeoutMs: 50 });
    stub.createDelayMs = 200;
    expect(await steps.run(request())).toMatchObject({ ended: 'never_started' });
    await until(() => stub.containers.size === 1);
    await steps.stop();
    expect(stub.containers.size).toBe(0);
  });

  it('rejects when nobody knows whether the command started', async () => {
    const impatient = new DockerClient({ socketPath: stub.socketPath, timeoutMs: 100 });
    stub.silent = /\/start$/;
    await expect(new StepRunner(impatient, s, stepRun).run(request())).rejects.toMatchObject({
      key: 'runner.docker.timeout',
    });
    expect(stub.containers.size).toBe(0);
  });

  it('reports why a step never started, as a code only', async () => {
    const codes: string[] = [];
    const steps = new StepRunner(docker, s, stepRun, { onFailure: (code) => codes.push(code) });
    stub.failures.set(/^POST \/containers\/create$/, 500);
    await steps.run(request());
    expect(codes).toEqual(['runner.docker.api_error']);
  });

  describe('clean-up (ADR-C05 D8)', () => {
    const state = `sdlc-ws-${RUN_ID}-state`;
    /** A run whose engine and runner died in the middle of a step. */
    const abandoned = async () => {
      await docker.volumeCreate(stepRun.names.volume, stepRun.labels);
      await createStateVolume(docker, s, RUN_ID, TENANT_ID);
      expect(stub.volumes.get(state)).toEqual(stepRun.labels);
      stub.hang = true;
      void runner()
        .run(request())
        .catch(() => undefined);
      await until(running);
      stub.calls.length = 0;
    };

    it('removes the step containers first, and both volumes', async () => {
      await abandoned();
      await teardownSandbox(docker, RUN_ID);
      expect([stub.containers.size, stub.volumes.size]).toEqual([0, 0]);
      const deletes = stub.trace.filter((call) => call.startsWith('DELETE '));
      expect(deletes[0]).toBe(`DELETE /containers/${NAME}`);
      expect(deletes.slice(-2)).toEqual([
        `DELETE /volumes/${stepRun.names.volume}`,
        `DELETE /volumes/${state}`,
      ]);
    });

    it('removes a temporary volume that lost its container, and no other volume', async () => {
      const temporary = 'f'.repeat(64);
      const other = 'e'.repeat(64);
      stub.volumes.set(temporary, { ...stepRun.labels });
      stub.volumes.set(other, { ...stepRun.labels, 'sdlc.run-id': OTHER_RUN });
      await teardownSandbox(docker, RUN_ID);
      expect([...stub.volumes.keys()]).toEqual([other]);
    });

    it('tries every temporary volume, and reports the one it could not remove', async () => {
      const [first, second] = ['a'.repeat(64), 'b'.repeat(64)];
      stub.volumes.set(first, { ...stepRun.labels });
      stub.volumes.set(second, { ...stepRun.labels });
      stub.failures.set(/^DELETE \/volumes\/a+$/, 500);
      await expect(teardownSandbox(docker, RUN_ID)).rejects.toBeInstanceOf(RunnerError);
      expect([...stub.volumes.keys()]).toEqual([first]);
    });

    it('a runner that starts again finds a run of which only the state volume is left', async () => {
      await createStateVolume(docker, s, RUN_ID, TENANT_ID);
      expect(await findRunObjects(docker, 'sdlc')).toEqual([
        { runId: RUN_ID, tenantId: TENANT_ID },
      ]);
    });

    it('leaves the steps of another run alone', async () => {
      await docker.volumeCreate(`sdlc-ws-${OTHER_RUN}-state`, {
        ...stepRun.labels,
        'sdlc.run-id': OTHER_RUN,
      });
      await abandoned();
      await teardownSandbox(docker, RUN_ID);
      expect([...stub.volumes.keys()]).toEqual([`sdlc-ws-${OTHER_RUN}-state`]);
    });

    it('reports a step container it cannot list or remove', async () => {
      await abandoned();
      stub.failures.set(/^GET \/containers\/json$/, 500);
      await expect(teardownSandbox(docker, RUN_ID)).rejects.toBeInstanceOf(RunnerError);
      stub.failures.clear();
      await teardownSandbox(docker, RUN_ID);
      expect(stub.containers.size).toBe(0);
    });
  });
});
