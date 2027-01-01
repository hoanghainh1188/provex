// #114 AC2 (design/ADR-C07 D5): the engine image on a real Docker Engine. `pnpm test:engine-image`
// (SDLC_ENGINE_IMAGE_TEST=1). `SDLC_ENGINE_IMAGE` (name@sha256:…) skips the build.
//
// - `just engine-image` prints a reference by digest, as the agent register takes it.
// - The labels name the adapter and the version of the engine; the runner's own check accepts it.
// - It runs as a person without rights and holds the binary and the CA certificates only.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { AGENT_ADAPTER_LABEL, AGENT_VERSION_LABEL } from '@provex/platform-contracts';
import { beforeAll, describe, expect, it } from 'vitest';

import { checkRuntimeImage } from '../../packages/core/src/agents/rules.js';
import { DockerClient } from '../../apps/runner/src/index.js';
import { ensureAdapterImage } from '../../apps/runner/src/sandbox/lifecycle.js';
import { repoRoot } from '../workspace/helpers';
import { docker, dockerSocket, quietly } from './runner/live-helpers';

const enabled = process.env.SDLC_ENGINE_IMAGE_TEST === '1';

describe.skipIf(!enabled)('#114 live: the engine image', () => {
  let image: string;

  beforeAll(() => {
    image =
      process.env.SDLC_ENGINE_IMAGE ??
      execFileSync(path.join(repoRoot(), 'engine/scripts/build-engine-image.sh'), {
        encoding: 'utf8',
      }).trim();
  }, 1_800_000);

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
    expect(config.User).toBe('65532:65532');
    const client = new DockerClient({ socketPath: dockerSocket() });
    await expect(ensureAdapterImage(client, image, 'provex-engine')).resolves.toBeUndefined();
    await expect(ensureAdapterImage(client, image, 'openhands')).rejects.toMatchObject({
      reason: 'adapter_mismatch',
    });
  });

  it('starts the engine, and holds nothing but the binary and the CA certificates', () => {
    expect(docker('run', '--rm', '--network', 'none', image, '--help')).toContain('aegis-local');
    const id = docker('create', image).trim();
    try {
      const files = execFileSync('sh', ['-c', 'docker export "$1" | tar -tf -', 'sh', id], {
        encoding: 'utf8',
      })
        .split('\n')
        .filter((name) => name !== '' && !name.endsWith('/'));
      // Docker adds these itself to every container.
      const own = files.filter(
        (name) => !/^(\.dockerenv|dev\/|etc\/(hostname|hosts|mtab|resolv\.conf)$)/.test(name),
      );
      expect(own.sort()).toEqual([
        'etc/ssl/certs/ca-certificates.crt',
        'usr/local/bin/aegis-local',
      ]);
    } finally {
      quietly('rm', '-f', id);
    }
  });
});
