// The image set of the ProvEx Engine on a real Docker Engine (#114, #158; design/ADR-C05 D1, D2,
// ADR-C07 D5). `pnpm test:engine-image` (SDLC_ENGINE_IMAGE_TEST=1). `SDLC_ENGINE_IMAGE`
// (name@sha256:…) skips the build; the step images its label names must then be there too.
//
// - `just engine-image` prints a reference by digest, as the agent register takes it.
// - The labels name the adapter, the version of the engine and the step images; the runner reads them.
// - The image holds the engine, the ACI and git: no shell, no package manager, no toolchain.
// - In the container the runner makes, it serves the Engine API and becomes healthy.
// - In the containers the runner makes, each step image fetches and passes the gate of its profile.
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { AGENT_ADAPTER_LABEL, AGENT_VERSION_LABEL } from '@provex/platform-contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { checkRuntimeImage } from '../../packages/core/src/agents/rules.js';
import {
  buildEngineSpec,
  createStateVolume,
  DockerClient,
  parseStepImages,
  runLabels,
  runnerSettingsFromEnv,
  runNames,
  runNetworkSpec,
  STEP_IMAGES_LABEL,
  StepRunner,
  teardownSandbox,
  type StepImages,
  type StepRequest,
} from '../../apps/runner/src/index.js';
import { ensureAdapterImage } from '../../apps/runner/src/sandbox/lifecycle.js';
import { repoRoot } from '../workspace/helpers';
import { BUSYBOX, docker, dockerSocket, quietly } from './runner/live-helpers';

const enabled = process.env.SDLC_ENGINE_IMAGE_TEST === '1';
const FIXTURES = 'engine/tests/fixtures';

/** The files of an image, without what Docker adds to every container. */
function filesOf(image: string): readonly { readonly mode: string; readonly name: string }[] {
  const id = docker('create', image);
  try {
    return execFileSync('sh', ['-c', 'docker export "$1" | tar -tvf -', 'sh', id], {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    })
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => ({
        mode: line.slice(0, 10),
        name: line.replace(/ (?:->|link to) .*$/, '').replace(/^.* /, ''),
      }))
      .filter(
        ({ mode, name }) =>
          !mode.startsWith('d') &&
          !/^(\.dockerenv$|dev\/|etc\/(hostname|hosts|mtab|resolv\.conf)$)/.test(name),
      );
  } finally {
    quietly('rm', '-f', id);
  }
}

describe.skipIf(!enabled)('live: the image set of the engine', () => {
  const instance = `c05-image-${crypto.randomBytes(4).toString('hex')}`;
  const tenantId = crypto.randomUUID();
  const settings = enabled ? runnerSettingsFromEnv({ SDLC_RUNNER_INSTANCE: instance }) : undefined!;
  const runs: string[] = [];
  let client: DockerClient;
  let image: string;
  let images: StepImages;

  /** A run with its state volume; it is removed after the tests. */
  const newRun = async () => {
    const runId = crypto.randomUUID();
    runs.push(runId);
    await createStateVolume(client, settings, runId, tenantId);
    return { runId, names: runNames(runId), labels: runLabels(instance, runId, tenantId) };
  };

  beforeAll(() => {
    image =
      process.env.SDLC_ENGINE_IMAGE ??
      execFileSync(path.join(repoRoot(), 'engine/scripts/build-engine-image.sh'), {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'inherit'],
      }).trim();
    client = new DockerClient({ socketPath: dockerSocket() });
    const label = docker(
      'inspect',
      '--format',
      `{{index .Config.Labels "${STEP_IMAGES_LABEL}"}}`,
      image,
    );
    images = parseStepImages(label);
  }, 3_600_000);

  afterAll(async () => {
    for (const runId of runs) await teardownSandbox(client, runId);
  }, 120_000);

  it('is named by digest, as the register takes it', () => {
    const [ref = '', digest = ''] = image.split('@');
    expect(checkRuntimeImage('provex-engine', { ref, digest })).toEqual({ ref, digest });
  });

  it('names its adapter and the version of the Cargo workspace; the runner accepts it', async () => {
    const config = JSON.parse(docker('inspect', '--format', '{{json .Config}}', image)) as {
      Labels: Record<string, string>;
      User: string;
    };
    const cargo = fs.readFileSync(path.join(repoRoot(), 'Cargo.toml'), 'utf8');
    const version = /\[workspace\.package\]\nversion = "([^"]+)"/.exec(cargo)?.[1];
    expect(config.Labels[AGENT_ADAPTER_LABEL]).toBe('provex-engine');
    expect(config.Labels[AGENT_VERSION_LABEL]).toBe(version);
    expect(config.User).toBe('10001:10001');
    await expect(ensureAdapterImage(client, image, 'provex-engine')).resolves.toBeUndefined();
    await expect(ensureAdapterImage(client, image, 'openhands')).rejects.toMatchObject({
      reason: 'adapter_mismatch',
    });
  });

  it('holds the engine, the ACI and git, and nothing else that runs', () => {
    const files = filesOf(image);
    const programs = files
      .filter(({ mode, name }) => /^-.*x/.test(mode) && !/\.so(\.[0-9.]+)?$/.test(name))
      .map(({ name }) => name);
    const own = ['usr/local/bin/aegis-aci', 'usr/local/bin/aegis-local'];
    expect(programs).toEqual(expect.arrayContaining([...own, 'usr/bin/git']));
    // git's own programs. Those of them that are scripts cannot run: there is no shell.
    const git = /^usr\/(bin\/(git|scalar)|libexec\/git-core\/|share\/git-core\/)/;
    expect(programs.filter((name) => !own.includes(name) && !git.test(name))).toEqual([]);
    for (const name of ['sh', 'busybox', 'apk', 'cargo', 'cc', 'node', 'python3', 'docker']) {
      expect(files.filter((file) => path.basename(file.name) === name)).toEqual([]);
    }
    expect(
      docker('run', '--rm', '--network', 'none', '--entrypoint', 'git', image, 'version'),
    ).toMatch(/^git version /);
  });

  it('gives the engine the same list of step images as the label', () => {
    const id = docker('create', image);
    try {
      const tar = execFileSync('docker', ['cp', `${id}:/etc/provex/step-images.json`, '-']);
      const file = execFileSync('tar', ['-xOf', '-'], { input: tar, encoding: 'utf8' });
      expect(parseStepImages(file)).toEqual(images);
    } finally {
      quietly('rm', '-f', id);
    }
  });

  it('serves the Engine API in the container of the runner, and becomes healthy', async () => {
    const { names, labels } = await newRun();
    await client.networkCreate(runNetworkSpec(names, labels));
    await client.volumeCreate(names.volume, labels);
    const sessionApiKey = crypto.randomBytes(32).toString('hex');
    await client.engineContainerCreate(
      names.container,
      buildEngineSpec({ names, labels, engineImage: image, sessionApiKey }, settings),
    );
    await client.containerStart(names.container);
    await vi.waitFor(
      async () => {
        const state = (await client.containerInspect(names.container))?.State;
        expect(state).toMatchObject({ Running: true, Health: { Status: 'healthy' } });
      },
      { timeout: 30_000, interval: 250 },
    );
    // Both volumes of the run belong to the user of the engine.
    const mounts = ['--mount', `type=volume,src=${names.volume},dst=/w`];
    mounts.push('--mount', `type=volume,src=${names.stateVolume},dst=/s`);
    const owners = docker('run', '--rm', ...mounts, BUSYBOX, 'stat', '-c', '%u:%g', '/w', '/s');
    expect(owners).toBe('10001:10001\n10001:10001');
  }, 60_000);

  it('does not start without a session key', () => {
    expect(() => docker('run', '--rm', '--network', 'none', image)).toThrow(/SESSION_API_KEY/);
  });

  /** A command of a profile; a profile writes it as an array of plain strings. */
  function command(profile: string, section: string, key: string): string[] | undefined {
    const text = fs.readFileSync(path.join(repoRoot(), `engine/profiles/${profile}.toml`), 'utf8');
    const body = new RegExp(`^\\[${section}\\]\\n([\\s\\S]*?)(?=^\\[)`, 'm').exec(text)?.[1] ?? '';
    const array = new RegExp(`^${key} = (\\[[\\s\\S]*?\\])$`, 'm').exec(body)?.[1];
    if (array === undefined) return undefined;
    return JSON.parse(array.replace(/,\s*\]$/, ']')) as string[];
  }

  const GATE = ['format', 'lint', 'typecheck', 'test', 'coverage'] as const;

  interface Case {
    readonly profile: string;
    readonly step: string;
    readonly fixture: string;
    /** The steps of the profile's gate. */
    readonly gate: readonly (typeof GATE)[number][];
    /** Files the fixture has not, for a gate that passes with the profile's own commands. */
    readonly files?: Readonly<Record<string, string>>;
    /** Makes the lockfile the fixture has not, or has with made-up hashes. */
    readonly lock?: readonly string[];
    /** Steps that fail on this machine for a reason outside the image. */
    readonly skipped?: readonly string[];
  }
  const CASES: readonly Case[] = [
    {
      profile: 'csharp',
      step: 'step-dotnet',
      fixture: 'csharp',
      gate: ['format', 'lint', 'test', 'coverage'],
      // The test platform of the SDK opens its session folder below /tmp with the flags of x86, so
      // on arm64 it ends with errno 22 after the tests passed. It does so in `standalone` too.
      skipped: process.arch === 'arm64' ? ['coverage'] : [],
    },
    {
      profile: 'go',
      step: 'step-go',
      fixture: 'go',
      gate: ['format', 'lint', 'test', 'coverage'],
      // No go.sum: `go` asks sum.golang.org and keeps its answers in /go/pkg/sumdb.
      files: {
        'id/id.go':
          '// Package id names a cart.\npackage id\n\nimport "github.com/google/uuid"\n\n' +
          '// New gives a name.\nfunc New() string { return uuid.NewString() }\n',
        'go.mod':
          'module example.com/fixture-go\n\ngo 1.22\n\nrequire github.com/google/uuid v1.6.0\n',
      },
      lock: ['go', 'mod', 'tidy'],
    },
    {
      profile: 'helm',
      step: 'step-helm',
      fixture: 'iac-helm',
      gate: ['lint', 'test'],
      files: { 'chart/ci/test-values.yaml': 'databaseSecret: shop-web-db\n' },
    },
    { profile: 'java', step: 'step-java', fixture: 'java', gate: ['lint', 'test', 'coverage'] },
    {
      profile: 'kotlin',
      step: 'step-kotlin',
      fixture: 'kotlin',
      gate: ['lint', 'test', 'coverage'],
    },
    {
      profile: 'php',
      step: 'step-php',
      fixture: 'php',
      gate: ['format', 'lint', 'test', 'coverage'],
      files: {
        'phpstan.neon': 'parameters:\n  level: 5\n  paths: [src]\n',
        'phpunit.xml':
          '<phpunit bootstrap="vendor/autoload.php"><testsuites><testsuite name="unit">' +
          '<directory>tests</directory></testsuite></testsuites>' +
          '<source><include><directory>src</directory></include></source></phpunit>\n',
      },
      lock: ['composer', 'update', '--no-install', '--no-interaction', '--no-scripts'],
    },
    {
      profile: 'python',
      step: 'step-python',
      fixture: 'python',
      gate: ['format', 'lint', 'test', 'coverage'],
      files: {
        'pyproject.toml': [
          '[project]',
          'name = "fixture-python"',
          'version = "0.1.0"',
          'requires-python = ">=3.12"',
          '[dependency-groups]',
          'dev = ["pytest==9.1.1", "pytest-cov==7.1.0"]',
          '[tool.pytest.ini_options]',
          'pythonpath = ["."]',
          '',
        ].join('\n'),
      },
      lock: ['uv', 'lock'],
    },
    {
      profile: 'rust',
      step: 'step-rust',
      fixture: 'rust',
      gate: ['format', 'lint', 'test', 'coverage'],
      files: {
        'Cargo.toml': [
          '[package]',
          'name = "fixture-rust"',
          'version = "0.1.0"',
          'edition = "2021"',
          '[dependencies]',
          'itoa = "=1.0.15"',
          '[workspace]',
          '',
        ].join('\n'),
      },
      lock: ['cargo', 'generate-lockfile'],
    },
    { profile: 'typescript', step: 'step-node', fixture: 'typescript', gate: [...GATE] },
  ];

  it.each(CASES)(
    '$step passes the gate of the $profile profile in step containers',
    async ({ profile, step, fixture, gate, files = {}, lock, skipped = [] }) => {
      const [digest, stepImage] = [...images].find(([, { name }]) => name === step)!;
      const { runId, names, labels } = await newRun();
      const caches = [...stepImage.caches.keys()];

      // What the engine prepares: the tree, and an empty folder for each cache.
      const helper = `c05-helper-${runId}`;
      const state = `type=volume,src=${names.stateVolume},dst=/state`;
      docker('run', '-d', '--name', helper, '--mount', state, BUSYBOX, 'sleep', '600');
      try {
        const folders = ['base/.git', ...caches.map((name) => `cache/${name}`)];
        docker('exec', helper, 'mkdir', '-p', ...folders.map((folder) => `/state/${folder}`));
        const tree = execFileSync('git', ['archive', `HEAD:${FIXTURES}/${fixture}`], {
          cwd: repoRoot(),
        });
        execFileSync('docker', ['exec', '-i', helper, 'tar', '-xf', '-', '-C', '/state/base'], {
          input: tree,
        });
        for (const [name, content] of Object.entries(files)) {
          const write = 'mkdir -p "$(dirname "$1")" && cat > "$1"';
          const target = `/state/base/${name}`;
          execFileSync('docker', ['exec', '-i', helper, 'sh', '-c', write, 'sh', target], {
            input: content,
          });
        }
        docker('exec', helper, 'chown', '-R', '10001:10001', '/state');
      } finally {
        quietly('rm', '-f', helper);
      }
      // The run network of the runner leads to the package proxy only, which has npm packages only.
      // This one leads out, so that every profile can fetch.
      const marks = Object.entries(labels).flatMap(([key, value]) => [
        '--label',
        `${key}=${value}`,
      ]);
      docker('network', 'create', ...marks, names.network);

      const steps = new StepRunner(client, settings, {
        names,
        labels,
        engineImage: image,
        images,
      });
      let lastStep = 0;
      const run = async (argv: string[], change: Partial<StepRequest>) => {
        const result = await steps.run({
          step_id: ++lastStep,
          kind: 'check',
          image: digest,
          argv,
          env: [{ name: 'CI', value: '1' }],
          tree: 'base',
          folder: '',
          caches,
          timeout_s: 600,
          ...change,
        });
        const shown = `${argv.join(' ')}\n${result.output.slice(-4000)}`;
        expect(result, shown).toMatchObject({ ended: 'exited', exit_code: 0 });
        expect(result.output, shown).not.toMatch(/read-only file system|EROFS/i);
      };
      const fetch = command(profile, 'dependencies', 'fetch');
      if (fetch !== undefined) {
        const env = [
          { name: 'CARGO_NET_OFFLINE', value: 'false' },
          { name: 'PIP_NO_INDEX', value: '0' },
          { name: 'UV_OFFLINE', value: '0' },
        ];
        if (lock !== undefined) await run([...lock], { kind: 'fetch', env });
        await run(fetch, { kind: 'fetch', env });
      }
      const commands = GATE.map((key) => ({ key, argv: command(profile, 'gate', key) }));
      expect(commands.filter(({ argv }) => argv !== undefined).map(({ key }) => key)).toEqual(gate);
      for (const { key, argv } of commands) {
        if (argv !== undefined && !skipped.includes(key)) await run(argv, {});
      }
      await teardownSandbox(client, runId);
    },
    900_000,
  );

  it('tests every step image of the label', () => {
    expect([...images.values()].map(({ name }) => name).sort()).toEqual(
      ['dotnet', 'go', 'helm', 'java', 'kotlin', 'node', 'php', 'python', 'rust'].map(
        (name) => `step-${name}`,
      ),
    );
  });
});
