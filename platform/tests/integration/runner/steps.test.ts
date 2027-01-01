// #128 (ADR-C05 D1, D2, D8) on a real Docker Engine: the engine container with the two volumes of its
// run, and steps next to it. From inside, a step sees its tree and nothing else of the run; it has
// no network, ends at its time limit, and nothing of the run is left after a stop or a crash.
//
// Part of `pnpm test:runner`; needs no database. Alone, on any Engine (`DOCKER_HOST`):
//   SDLC_RUNNER_TEST=1 pnpm exec vitest run --config vitest.integration.config.ts \
//     platform/tests/integration/runner/steps.test.ts
import crypto from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  buildEngineSpec,
  createStateVolume,
  DockerClient,
  LABELS,
  MAX_STEP_OUTPUT_CHARS,
  parseStepImages,
  runLabels,
  runnerSettingsFromEnv,
  runNames,
  runNetworkSpec,
  stepName,
  StepRunner,
  teardownSandbox,
  type StepRequest,
  type StepResult,
  type StepRun,
} from '../../../apps/runner/src/index.js';
import {
  buildFixtureImage,
  docker,
  dockerSocket,
  liveEnabled,
  liveRuntimeEnv,
  liveRuntimeOption,
  type FixtureImage,
} from './live-helpers';

const suffix = crypto.randomBytes(4).toString('hex');
const instance = `c05-steps-${suffix}`;
const runId = crypto.randomUUID();
const tenantId = crypto.randomUUID();
const names = runNames(runId);
const labels = runLabels(instance, runId, tenantId);

/**
 * A rootless Engine without systemd has no cgroups: it ignores every limit, and this step would eat
 * the memory of the machine. The server set-up checks for cgroups (deploy README).
 */
const memoryLimits = liveEnabled && docker('info', '--format', '{{.CgroupDriver}}') !== 'none';

describe.skipIf(!liveEnabled)('#128 live: the steps of an engine run', () => {
  const settings = runnerSettingsFromEnv({
    SDLC_RUNNER_INSTANCE: instance,
    SDLC_RUNNER_STEP_MEMORY_MB: '256',
    SDLC_RUNNER_STEP_CPUS: '1',
    ...liveRuntimeEnv(),
  });
  let client: DockerClient;
  let fixture: FixtureImage;
  let run: StepRun;
  let steps: StepRunner;
  let lastStep = 0;

  const connect = () => new DockerClient({ socketPath: dockerSocket(), ...liveRuntimeOption() });
  const digest = () => fixture.image.split('@')[1]!;

  beforeAll(async () => {
    client = connect();
    fixture = await buildFixtureImage(suffix, { dir: 'fixture-step', name: 'c05-step' });
    const label = {
      version: 1,
      images: {
        [digest()]: {
          name: 'c05-step',
          caches: { deps: '/cache/deps', missing: '/cache/missing' },
          // A cache inside a writable folder, as cargo's registry is.
          writable: ['/home/step', '/cache'],
        },
      },
    };
    run = {
      names,
      labels,
      engineImage: fixture.image,
      images: parseStepImages(JSON.stringify(label)),
    };
    await client.networkCreate(runNetworkSpec(names, labels));
    await client.volumeCreate(names.volume, labels);
    await createStateVolume(client, settings, runId, tenantId);
    const sessionApiKey = crypto.randomBytes(32).toString('hex');
    await client.engineContainerCreate(
      names.container,
      buildEngineSpec({ ...run, sessionApiKey }, settings),
    );
    await client.containerStart(names.container);
    await vi.waitFor(
      async () => expect(await client.containerLogs(names.container)).toContain('ready'),
      { timeout: 30_000, interval: 200 },
    );
    steps = new StepRunner(client, settings, run);
  }, 180_000);

  afterAll(async () => {
    await teardownSandbox(client, runId);
    fixture.cleanup();
  }, 60_000);

  const request = (script: string, change: Partial<StepRequest> = {}): StepRequest => ({
    step_id: ++lastStep,
    kind: 'check',
    image: digest(),
    argv: ['sh', '-c', script],
    env: [],
    tree: 'work',
    folder: '',
    caches: [],
    timeout_s: 30,
    ...change,
  });
  const containers = () =>
    docker('ps', '-aq', '--filter', `label=${LABELS.runId}=${runId}`)
      .split('\n')
      .filter((line) => line !== '');
  const volumes = () =>
    docker('volume', 'ls', '-q', '--filter', `label=${LABELS.runId}=${runId}`)
      .split('\n')
      .filter((line) => line !== '');
  /** Starts a step that would run for a minute, and waits until its container runs. */
  const longStep = async (runner: StepRunner): Promise<{ result: Promise<StepResult> }> => {
    const result = runner.run(request('sleep 60', { timeout_s: 60 }));
    // The crash test never awaits it.
    result.catch(() => undefined);
    const name = stepName(runId, lastStep);
    await vi.waitFor(
      async () => expect((await client.containerInspect(name))?.State.Running).toBe(true),
      { timeout: 15_000, interval: 100 },
    );
    return { result };
  };

  it('shows a step its tree, and nothing else of the run', async () => {
    const script = `
      id -u; pwd; cat tree
      echo x > app/new && echo tree-writable
      echo x > .git/config || echo git-read-only
      mv .git moved || echo git-stays
      echo x > /state/x || echo root-read-only
      echo x > /cache/deps/x || echo cache-read-only
      cat /cache/deps/seed || echo cache-not-from-image
      cat /home/step/seed && echo x > /home/step/new && echo home-writable
      echo 'echo tmp-exec' > /tmp/x && chmod +x /tmp/x && /tmp/x
      ls -A /state /workspace
      echo "net: $(cut -d: -f1 /proc/net/dev | tail -n +3 | tr -d ' ' | tr '\\n' ' ')"
      echo "env: $(env | cut -d= -f1 | sort | tr '\\n' ' ')"
    `;
    const env = [{ name: 'CI', value: '1' }];
    const result = await steps.run(request(script, { caches: ['deps'], env }));
    expect(result).toMatchObject({ ended: 'exited', output_truncated: false });
    for (const line of [
      '10001\n/work\nwork\n',
      'tree-writable',
      'git-read-only',
      'git-stays',
      'root-read-only',
      'cache-read-only',
      'cache-not-from-image',
      'from-image\nhome-writable',
      'tmp-exec',
    ]) {
      expect(result.output).toContain(line);
    }
    // The step's user owns /state in the image, so only the read-only root stops the write. The
    // image has both folders, but empty: neither volume of the run is there.
    expect(result.output).toMatch(/\/state:\n\n\/workspace:\n(?:\n)?net:/);
    // The kernel adds unused tunnel devices to every network namespace; only eth0 leads out.
    expect(result.output).toMatch(/net: .*\blo\b/);
    expect(result.output).not.toMatch(/net: .*eth/);
    expect(result.output).not.toMatch(/env:.*(SESSION|KEY|TOKEN)/);
  });

  it('gives back the exit code and stderr', async () => {
    expect(await steps.run(request('echo no >&2; exit 7'))).toMatchObject({
      ended: 'exited',
      exit_code: 7,
      output: 'no\n',
    });
  });

  it('runs in a folder of the tree; a link to the change leads nowhere', async () => {
    const inFolder = await steps.run(request('pwd', { folder: 'app' }));
    expect(inFolder.output).toBe('/work/app\n');
    await steps.run(request('ln -s ../change leak; ln -s /state/change leak2'));
    const read = await steps.run(request('cat leak/patch leak2/patch'));
    expect(read.ended).toBe('exited');
    expect(read.exit_code).not.toBe(0);
    expect(read.output).not.toContain('secret-change');
    expect((await steps.run(request('pwd; cat patch', { folder: 'leak' }))).output).not.toContain(
      'secret-change',
    );
  });

  it('a fetch writes the cache on the network of the run; a check only reads it', async () => {
    const fetched = await steps.run(
      request('cat tree; echo dep > /cache/deps/dep; cat /proc/net/dev', {
        kind: 'fetch',
        tree: 'base',
        caches: ['deps'],
      }),
    );
    expect(fetched.output).toMatch(/^base\n[\s\S]*eth0/);
    const checked = await steps.run(request('cat /cache/deps/dep', { caches: ['deps'] }));
    expect(checked).toMatchObject({ exit_code: 0, output: 'dep\n' });
  });

  it('never starts without the folder of a cache', async () => {
    expect(await steps.run(request('true', { caches: ['missing'] }))).toMatchObject({
      ended: 'never_started',
    });
  });

  it('ends at its time limit and keeps the output', async () => {
    const started = Date.now();
    const result = await steps.run(request('echo before; sleep 60', { timeout_s: 2 }));
    expect(result).toMatchObject({ ended: 'timed_out', exit_code: null, output: 'before\n' });
    expect(Date.now() - started).toBeLessThan(20_000);
  }, 40_000);

  it('cuts a large output and keeps its end', async () => {
    // More than the two log files of 64 MiB hold.
    const script = 'yes 0123456789012345678901234567890 | head -c 150000000; echo; echo the-end';
    const result = await steps.run(request(script, { timeout_s: 100 }));
    expect(result).toMatchObject({ ended: 'exited', exit_code: 0, output_truncated: true });
    expect(result.output).toHaveLength(MAX_STEP_OUTPUT_CHARS);
    expect(result.output.endsWith('\nthe-end\n')).toBe(true);
  }, 150_000);

  it.skipIf(!memoryLimits)(
    'says when the memory of the step ran out',
    async () => {
      expect(await steps.run(request('tail /dev/zero'))).toMatchObject({ ended: 'out_of_memory' });
    },
    40_000,
  );

  it('a stop ends the running step', async () => {
    const runner = new StepRunner(client, settings, run);
    const { result } = await longStep(runner);
    await runner.stop();
    expect(await result).toMatchObject({ ended: 'cancelled' });
  }, 40_000);

  it('has left no step container and no temporary volume', () => {
    expect(containers()).toHaveLength(1);
    expect(volumes().sort()).toEqual([names.volume, names.stateVolume].sort());
  });

  it('after a crash, the clean-up of the run removes every container and volume', async () => {
    // Nobody waits for this step any more: its runner "died", and the engine too.
    await longStep(new StepRunner(connect(), settings, run));
    docker('kill', names.container);
    expect(containers()).toHaveLength(2);
    await teardownSandbox(connect(), runId);
    expect([containers(), volumes()]).toEqual([[], []]);
  }, 60_000);
});
