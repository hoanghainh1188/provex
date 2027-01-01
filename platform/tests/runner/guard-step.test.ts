// The guards of a ProvEx Engine run (issue #128, ADR-C05 D1, D2, ADR-M25 §2.5): a step container
// runs any command, but sees only folders below its run's state volume; the engine container has
// exactly the two volumes of its run; the guard of the other sandboxes does not change.
import { describe, expect, it } from 'vitest';

import {
  assertSafeContainerSpec,
  assertSafeEngineSpec,
  assertSafeStepSpec,
  buildEngineSpec,
  buildSandboxSpec,
  buildStepSpec,
  RunnerError,
  STEP_ENV_ALLOWLIST,
  stepName,
  type EngineContainerSpec,
  type StepContainerSpec,
  type StepRequest,
} from '../../apps/runner/src/index.js';
import { RUN_ID, settings } from './helpers.js';
import { ENGINE_IMAGE, NODE, OTHER_RUN, request, RUST_IMAGE, stepRun } from './step-helpers.js';

interface Raw {
  [key: string]: unknown;
  Env: string[];
  Labels: Record<string, string>;
  HostConfig: {
    [key: string]: unknown;
    Mounts: Record<string, unknown>[];
    Tmpfs: Record<string, string>;
  };
}

const refusedWith = (check: string, fn: () => void): void => {
  let error: unknown;
  try {
    fn();
  } catch (caught) {
    error = caught;
  }
  expect(error).toBeInstanceOf(RunnerError);
  expect((error as RunnerError).params).toEqual({ check });
};

const NAME = stepName(RUN_ID, 7);
const STATE = `sdlc-ws-${RUN_ID}-state`;
const s = settings();
const build = (change: Partial<StepRequest> = {}) => buildStepSpec(stepRun, request(change), s);
const changed = (
  change: (raw: Raw) => void,
  from: Partial<StepRequest> = {},
): StepContainerSpec => {
  const raw = structuredClone(build(from)) as unknown as Raw;
  change(raw);
  return raw as unknown as StepContainerSpec;
};
const check = (spec: StepContainerSpec, kind: StepRequest['kind'] = 'check', name = NAME) =>
  assertSafeStepSpec(name, spec, {
    kind,
    engineImage: ENGINE_IMAGE,
    images: stepRun.images,
    npmRegistry: s.npmRegistry,
  });

describe('a step container', () => {
  it('is as hardened as a sandbox, with limits of its own and no network', () => {
    const own = settings({ SDLC_RUNNER_STEP_MEMORY_MB: '1024', SDLC_RUNNER_STEP_CPUS: '3' });
    const spec = buildStepSpec(stepRun, request(), own);
    expect(() => check(spec)).not.toThrow();
    expect(spec).toMatchObject({
      Image: RUST_IMAGE,
      User: '10001:10001',
      Env: ['CI=1'],
      Entrypoint: ['cargo'],
      Cmd: ['test', '--locked'],
      WorkingDir: '/work',
      HostConfig: {
        NetworkMode: 'none',
        ReadonlyRootfs: true,
        CapDrop: ['ALL'],
        SecurityOpt: ['no-new-privileges:true'],
        Memory: 1024 * 1024 * 1024,
        MemorySwap: 1024 * 1024 * 1024,
        NanoCpus: 3e9,
      },
    });
  });

  it('mounts its tree, the read-only .git and cache, and the writable folders', () => {
    const volume = (Subpath: string, Target: string, ReadOnly: boolean) => ({
      Type: 'volume',
      Source: STATE,
      Target,
      ReadOnly,
      VolumeOptions: { NoCopy: true, Subpath },
    });
    const temporary = (Target: string) => ({
      Type: 'volume',
      Target,
      ReadOnly: false,
      VolumeOptions: { Labels: stepRun.labels },
    });
    expect(build().HostConfig.Mounts).toEqual([
      volume('work', '/work', false),
      volume('work/.git', '/work/.git', true),
      volume('cache/cargo-registry', '/usr/local/cargo/registry', true),
      temporary('/home/aegis'),
      temporary('/usr/local/cargo'),
    ]);
  });

  it('a fetch runs on the base tree, on the network of the run, and writes the cache', () => {
    const spec = build({ kind: 'fetch', tree: 'base' });
    expect(() => check(spec, 'fetch')).not.toThrow();
    expect(spec.HostConfig.NetworkMode).toBe(`sdlc-run-${RUN_ID}`);
    expect(spec.Env).toEqual([
      'CI=1',
      'NPM_CONFIG_REGISTRY=http://npm-proxy:4873/',
      'COREPACK_NPM_REGISTRY=http://npm-proxy:4873',
    ]);
    expect(spec.HostConfig.Mounts.map((m) => [m.Target, m.ReadOnly])).toEqual([
      ['/work', false],
      ['/work/.git', true],
      ['/usr/local/cargo/registry', false],
      ['/home/aegis', false],
      ['/usr/local/cargo', false],
    ]);
  });

  it('the engine cannot choose the registry of a fetch, whether the runner has one or not', () => {
    const fetch = { kind: 'fetch', tree: 'base' } as const;
    for (const name of ['NPM_CONFIG_REGISTRY', 'COREPACK_NPM_REGISTRY']) {
      const env = [{ name, value: 'http://evil.example/' }];
      refusedWith('env', () => check(build({ ...fetch, env }), 'fetch'));
      const none = { ...s, npmRegistry: undefined };
      refusedWith('env', () =>
        assertSafeStepSpec(NAME, buildStepSpec(stepRun, request({ ...fetch, env }), none), {
          kind: 'fetch',
          engineImage: ENGINE_IMAGE,
          images: stepRun.images,
          npmRegistry: undefined,
        }),
      );
    }
    refusedWith('env', () =>
      check(
        changed((r) => (r.Env[1] = 'NPM_CONFIG_REGISTRY=http://evil.example/'), fetch),
        'fetch',
      ),
    );
  });

  it('mounts the whole tree for a folder of a monorepo', () => {
    const spec = build({ folder: 'apps/web' });
    expect(() => check(spec)).not.toThrow();
    expect(spec.WorkingDir).toBe('/work/apps/web');
    expect(spec.HostConfig.Mounts[0]?.Target).toBe('/work');
  });

  it('accepts every name of the environment allowlist, and holds no secret name', () => {
    const env = [...STEP_ENV_ALLOWLIST].sort().map((name) => ({ name, value: 'x' }));
    expect(() => check(build({ env }))).not.toThrow();
    for (const name of STEP_ENV_ALLOWLIST) expect(name).not.toMatch(/KEY|TOKEN|SECRET|PASSWORD/);
  });

  it('cannot be built for an unknown image or cache', () => {
    refusedWith('step_image', () => build({ image: `sha256:${'f'.repeat(64)}` }));
    refusedWith('step_cache', () => build({ caches: ['npm'] }));
  });

  it.each<[string, string, (raw: Raw) => void]>([
    [
      'another image digest',
      'step_image',
      (r) => (r.Image = RUST_IMAGE.replace(/a{64}$/, 'f'.repeat(64))),
    ],
    [
      'the digest from another registry',
      'step_image',
      (r) => (r.Image = RUST_IMAGE.replace('registry.internal', 'evil.example')),
    ],
    ['an image without a digest', 'step_image', (r) => (r.Image = 'step-rust:latest')],
    ['another user', 'user', (r) => (r.User = '0:0')],
    ['a network for a check', 'network', (r) => (r.HostConfig.NetworkMode = `sdlc-run-${RUN_ID}`)],
    ['the bridge network', 'network', (r) => (r.HostConfig.NetworkMode = 'bridge')],
    ['a virtual key', 'env', (r) => r.Env.push('LITELLM_API_KEY=x')],
    ['the session key', 'env', (r) => r.Env.push('SESSION_API_KEY=x')],
    ['the registry of a fetch', 'env', (r) => r.Env.push('NPM_CONFIG_REGISTRY=http://x')],
    ['a name twice', 'env', (r) => r.Env.push('CI=2')],
    ['a folder outside the tree', 'working_dir', (r) => (r.WorkingDir = '/work/../state')],
    ['another working directory', 'working_dir', (r) => (r.WorkingDir = '/workx')],
    ['no command', 'step_command', (r) => (r.Entrypoint = [])],
    ['no labels of the run', 'labels', (r) => (r.Labels = {})],
    ['labels of another run', 'labels', (r) => (r.Labels['sdlc.run-id'] = OTHER_RUN)],
    ['no instance label', 'labels', (r) => delete r.Labels['sdlc.runner-instance']],
    ['an unknown option', 'unknown_option', (r) => (r.Healthcheck = {})],
    ['an unknown host option', 'unknown_host_option', (r) => (r.HostConfig.Ulimits = [])],
    ['a writable root', 'read_only', (r) => (r.HostConfig.ReadonlyRootfs = false)],
    ['kept capabilities', 'capabilities', (r) => (r.HostConfig.CapDrop = [])],
    ['new privileges', 'security_opt', (r) => (r.HostConfig.SecurityOpt = [])],
    ['no memory limit', 'memory', (r) => (r.HostConfig.Memory = 0)],
    ['swap', 'memory', (r) => (r.HostConfig.MemorySwap = -1)],
    ['no CPU limit', 'cpus', (r) => (r.HostConfig.NanoCpus = 0)],
    ['no process limit', 'pids', (r) => (r.HostConfig.PidsLimit = -1)],
    ['an unbounded log', 'log_config', (r) => (r.HostConfig.LogConfig = { Type: 'json-file' })],
    ['a second tmpfs', 'tmpfs', (r) => (r.HostConfig.Tmpfs['/run'] = 'rw')],
    ['automatic removal', 'lifecycle', (r) => (r.HostConfig.AutoRemove = true)],
    ['a runtime nobody configured', 'runtime', (r) => (r.HostConfig.Runtime = 'runsc')],
  ])('refuses %s', (_name, code, change) => {
    refusedWith(code, () => check(changed(change)));
  });

  const subpath = (raw: Raw, index: number, value: string) => {
    raw.HostConfig.Mounts[index]!.VolumeOptions = { NoCopy: true, Subpath: value };
  };
  it.each<[string, (raw: Raw) => void]>([
    [
      "another run's volume",
      (r) => (r.HostConfig.Mounts[0]!.Source = `sdlc-ws-${OTHER_RUN}-state`),
    ],
    ['the repository volume', (r) => (r.HostConfig.Mounts[0]!.Source = `sdlc-ws-${RUN_ID}`)],
    ['.. in a folder', (r) => subpath(r, 0, 'work/../change')],
    ['the change of the run', (r) => subpath(r, 0, 'change')],
    ['the change as a cache', (r) => subpath(r, 2, 'change')],
    ['the event queue', (r) => subpath(r, 2, 'events.jsonl')],
    ['.. in a cache', (r) => subpath(r, 2, 'cache/../change')],
    ['the whole state volume', (r) => subpath(r, 0, '')],
    ['the state volume without a folder', (r) => delete r.HostConfig.Mounts[0]!.VolumeOptions],
    ['a writable .git', (r) => (r.HostConfig.Mounts[1]!.ReadOnly = false)],
    ['no .git mount', (r) => r.HostConfig.Mounts.splice(1, 1)],
    ['the .git of the other tree', (r) => subpath(r, 1, 'base/.git')],
    ['a writable cache', (r) => (r.HostConfig.Mounts[2]!.ReadOnly = false)],
    ['a cache at another place', (r) => (r.HostConfig.Mounts[2]!.Target = '/home/aegis/x')],
    ['a cache of another name', (r) => subpath(r, 2, 'cache/cargo-git')],
    [
      'a cache that fills from the image',
      (r) => (r.HostConfig.Mounts[2]!.VolumeOptions = { Subpath: 'cache/cargo-registry' }),
    ],
    ['a mount twice', (r) => r.HostConfig.Mounts.push(structuredClone(r.HostConfig.Mounts[2]!))],
    ['a writable folder the label does not list', (r) => (r.HostConfig.Mounts[3]!.Target = '/etc')],
    [
      'a temporary volume without the labels',
      (r) => (r.HostConfig.Mounts[3]!.VolumeOptions = { Labels: {} }),
    ],
    [
      'a volume driver',
      (r) =>
        (r.HostConfig.Mounts[3]!.VolumeOptions = {
          Labels: r.Labels,
          DriverConfig: { Name: 'local', Options: { type: 'none', o: 'bind', device: '/' } },
        }),
    ],
    ['an unknown mount option', (r) => (r.HostConfig.Mounts[0]!.Consistency = 'cached')],
  ])('refuses %s', (_name, change) => {
    refusedWith('mounts', () => check(changed(change)));
  });

  // JSON drops a key whose value is undefined, so Docker would get the spec without the field.
  it.each<[string, string, (raw: Raw) => void]>([
    [
      'the folder of a mount',
      'mounts',
      (r) => (r.HostConfig.Mounts[0]!.VolumeOptions = { NoCopy: true, fake: undefined }),
    ],
    [
      'the read-only flag of .git',
      'mounts',
      (r) => {
        delete r.HostConfig.Mounts[1]!.ReadOnly;
        r.HostConfig.Mounts[1]!.fake = undefined;
      },
    ],
    ['the restart policy', 'lifecycle', (r) => (r.HostConfig.RestartPolicy = { fake: undefined })],
    [
      'the log size',
      'log_config',
      (r) => (r.HostConfig.LogConfig = { Type: 'local', fake: undefined }),
    ],
  ])('refuses an undefined key in the place of %s', (_name, code, change) => {
    refusedWith(code, () => check(changed(change)));
  });

  it('refuses a bind mount', () => {
    const spec = changed((r) =>
      r.HostConfig.Mounts.push({ Type: 'bind', Source: '/', Target: '/h' }),
    );
    expect(() => check(spec)).toThrow(RunnerError);
  });

  it('refuses a fetch on the work tree', () => {
    refusedWith('mounts', () =>
      check(
        changed(
          (r) => {
            subpath(r, 0, 'work');
            subpath(r, 1, 'work/.git');
          },
          { kind: 'fetch', tree: 'base' },
        ),
        'fetch',
      ),
    );
  });

  it('refuses a check that was built as a fetch', () => {
    refusedWith('network', () => check(build({ kind: 'fetch', tree: 'base', env: [] }), 'check'));
  });

  it.each([`sdlc-step-${OTHER_RUN}-7`, `sdlc-sandbox-${RUN_ID}`, `sdlc-step-${RUN_ID}-0`])(
    'refuses the name %s',
    (name) => {
      expect(() => check(build(), 'check', name)).toThrow(RunnerError);
    },
  );

  it('names exactly the configured runtime', () => {
    const gvisor = settings({ SDLC_RUNNER_SANDBOX_RUNTIME: 'runsc' });
    const spec = buildStepSpec(stepRun, request({ image: NODE, caches: [] }), gvisor);
    const context = {
      kind: 'check',
      engineImage: ENGINE_IMAGE,
      images: stepRun.images,
      npmRegistry: undefined,
    } as const;
    expect(spec.HostConfig.Runtime).toBe('runsc');
    expect(() => assertSafeStepSpec(NAME, spec, context, 'runsc')).not.toThrow();
    refusedWith('runtime', () => assertSafeStepSpec(NAME, build(), context, 'runsc'));
  });
});

describe('the engine container', () => {
  const engine = (): EngineContainerSpec =>
    buildEngineSpec({ ...stepRun, sessionApiKey: 'k'.repeat(43) }, s);
  const container = stepRun.names.container;
  const engineWith = (change: (raw: Raw) => void): EngineContainerSpec => {
    const raw = structuredClone(engine()) as unknown as Raw;
    change(raw);
    return raw as unknown as EngineContainerSpec;
  };

  it('has exactly the two volumes of its run', () => {
    const spec = engine();
    expect(() => assertSafeEngineSpec(container, spec)).not.toThrow();
    expect(spec.HostConfig.Mounts).toEqual([
      { Type: 'volume', Source: `sdlc-ws-${RUN_ID}`, Target: '/workspace', ReadOnly: false },
      { Type: 'volume', Source: STATE, Target: '/state', ReadOnly: false },
    ]);
    expect(spec.Env).toEqual([`SESSION_API_KEY=${'k'.repeat(43)}`]);
  });

  it.each<[string, string, (raw: Raw) => void]>([
    ['one volume', 'mounts', (r) => r.HostConfig.Mounts.pop()],
    ['a third volume', 'mounts', (r) => r.HostConfig.Mounts.push({ ...r.HostConfig.Mounts[0]! })],
    [
      "another run's state",
      'mounts',
      (r) => (r.HostConfig.Mounts[1]!.Source = `sdlc-ws-${OTHER_RUN}-state`),
    ],
    ['a command', 'unknown_option', (r) => (r.Cmd = ['sh'])],
    ['no network of the run', 'network', (r) => (r.HostConfig.NetworkMode = 'bridge')],
    ['a provider key', 'env', (r) => r.Env.push('ANTHROPIC_API_KEY=x')],
    ['an image without a digest', 'image_not_pinned', (r) => (r.Image = 'engine:1')],
    ['another user', 'user', (r) => (r.User = '0:0')],
    ['a writable root', 'read_only', (r) => (r.HostConfig.ReadonlyRootfs = false)],
  ])('refuses %s', (_name, code, change) => {
    refusedWith(code, () => assertSafeEngineSpec(container, engineWith(change)));
  });

  it('is not a sandbox for the guard of the other agents, nor a sandbox an engine', () => {
    const sandbox = buildSandboxSpec(
      {
        ...stepRun,
        image: ENGINE_IMAGE,
        sessionApiKey: 'k'.repeat(43),
        agentSecretKey: 'k'.repeat(43),
      },
      s,
    );
    expect(() => assertSafeContainerSpec(container, sandbox)).not.toThrow();
    expect(() => assertSafeContainerSpec(container, engine())).toThrow(RunnerError);
    expect(() => assertSafeEngineSpec(container, sandbox)).toThrow(RunnerError);
  });
});
