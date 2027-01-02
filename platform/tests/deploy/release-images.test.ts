// D-08 V04 (design/ADR-M66) and V15 (design/ADR-M94): the platform's images on GHCR for a release.
// - Compose uses the published images by digest on a release checkout (the release's images.lock,
//   an asset of its GitHub Release; the overlay docker-compose.images.yml; scripts/images.sh) and
//   builds locally everywhere else (V15 AC5);
// - the README says how to verify them, with the identity the workflow signs with.
// The release workflows are still in governed-adlc-fw; #9 brings them here with their tests.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';

import { loadCompose, readDeployFile, root } from './compose';

const PREFIX = 'ghcr.io/hoanghainh1188/governed-adlc-fw';
const LOCK_NAMES: Record<string, string> = {
  API: 'sdlc-api',
  WORKER: 'sdlc-worker',
  RUNNER: 'sdlc-runner',
  OTEL_COLLECTOR: 'sdlc-otel-collector',
  SANDBOX_NODE24: 'sandbox-node24',
  TOOL_PROJECT_DOCS: 'tool-project-docs',
  TOOL_CODE_INDEX: 'tool-code-index',
  DOCREADER: 'sdlc-docreader',
  INTERCEPTOR: 'sdlc-interceptor',
};

const read = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');
const readme = read('platform/deploy/README.md');

describe('V04: one registry path and one list of images', () => {
  it('uses one registry path everywhere', () => {
    expect(readDeployFile('scripts/images.sh')).toContain(`PREFIX="${PREFIX}"`);
    expect(readme).toContain(PREFIX);
  });

  it('images.sh reads every image from the lock file', () => {
    expect(readDeployFile('scripts/images.sh')).toContain(
      `NAMES="${Object.keys(LOCK_NAMES).join(' ')}"`,
    );
  });
});

describe('V04, V15: Compose uses the published images on a release checkout only', () => {
  it('the lock file is not in the repository; a downloaded one is ignored (ADR-M94 §2.4)', () => {
    const tracked = spawnSync('git', ['-C', root, 'ls-files', 'platform/deploy/images.lock']);
    expect(String(tracked.stdout).trim()).toBe('');
    const ignored = spawnSync('git', [
      '-C',
      root,
      'check-ignore',
      '-q',
      'platform/deploy/.images/v9.9.9.lock',
    ]);
    expect(ignored.status).toBe(0);
  });

  it('the overlay covers every service Compose builds, removes its build and names its lock entry', () => {
    const text = readDeployFile('docker-compose.images.yml');
    const overlay = parse(text, { customTags: [{ tag: '!reset', resolve: () => null }] }) as {
      services: Record<string, { image?: string; build?: unknown; pull_policy?: string }>;
    };
    const built = Object.entries(loadCompose().services)
      .filter(([, s]) => (s as { build?: unknown }).build)
      .map(([name]) => name)
      .sort();
    expect(Object.keys(overlay.services).sort()).toEqual(built);
    expect(text.match(/^ {4}build: !reset null$/gm)?.length).toBe(built.length);
    for (const s of Object.values(overlay.services)) {
      expect(s.build).toBeNull();
      expect(s.image).toMatch(/^\$\{SDLC_IMAGE_[A-Z_]+:\?/);
      expect(s.pull_policy).toBe('missing');
    }
    for (const n of ['API', 'WORKER', 'RUNNER', 'OTEL_COLLECTOR'])
      expect(text).toContain(`\${SDLC_IMAGE_${n}:?`);
  });

  it('up.sh adds the overlay only in the published mode, with the lock entries', () => {
    const up = readDeployFile('scripts/up.sh');
    expect(up).toContain('scripts/images.sh" mode');
    expect(up).toContain('scripts/images.sh" export');
    expect(up).toContain('-f "$deploy_dir/docker-compose.images.yml"');
    const trial = read('platform/deploy/trial/src/up.ts');
    expect(trial).toContain("['get', 'SANDBOX_NODE24']");
  });
});

describe('V04, V15: scripts/images.sh (ADR-M94 §2.4)', () => {
  const temp: string[] = [];
  afterAll(() => {
    for (const dir of temp) fs.rmSync(dir, { recursive: true, force: true });
  });
  const mkdir = (prefix: string) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    temp.push(dir);
    return dir;
  };

  const digest = (c: string) => `sha256:${c.repeat(64)}`;
  const completeLock = (version: string, prefix = PREFIX) =>
    [
      `SDLC_IMAGES_VERSION=${version}`,
      ...Object.entries(LOCK_NAMES).map(
        ([n, image], i) => `SDLC_IMAGE_${n}=${prefix}/${image}@${digest('abcdef012'[i]!)}`,
      ),
    ].join('\n') + '\n';

  /** A throw-away tree with the script and a package.json; Git when asked. No lock file. */
  function tree(opts: { pkg: string; git?: 'tagged' | 'untagged' | 'dirty' | 'other-tag' }) {
    const dir = mkdir('sdlc-images-');
    fs.mkdirSync(path.join(dir, 'platform/deploy/scripts'), { recursive: true });
    fs.copyFileSync(
      path.join(root, 'platform/deploy/scripts/images.sh'),
      path.join(dir, 'platform/deploy/scripts/images.sh'),
    );
    fs.writeFileSync(path.join(dir, '.gitignore'), 'platform/deploy/.images/\n');
    fs.writeFileSync(
      path.join(dir, 'package.json'),
      `{\n  "name": "x",\n  "version": "${opts.pkg}",\n  "dependencies": { "y": { "version": "9.9.9" } }\n}\n`,
    );
    if (opts.git) {
      const git = (...args: string[]) => {
        const r = spawnSync('git', ['-C', dir, ...args], {
          encoding: 'utf8',
          env: {
            ...process.env,
            GIT_AUTHOR_NAME: 't',
            GIT_AUTHOR_EMAIL: 't@example.invalid',
            GIT_COMMITTER_NAME: 't',
            GIT_COMMITTER_EMAIL: 't@example.invalid',
            GIT_CONFIG_GLOBAL: '/dev/null',
            GIT_CONFIG_NOSYSTEM: '1',
          },
        });
        expect(r.status, r.stderr).toBe(0);
      };
      git('init', '-q');
      git('add', '-A');
      git('commit', '-q', '-m', 'release');
      if (opts.git === 'other-tag') git('tag', 'v0.0.9');
      else if (opts.git !== 'untagged') git('tag', `v${opts.pkg}`);
      if (opts.git === 'dirty') fs.appendFileSync(path.join(dir, 'package.json'), '\n');
    }
    return dir;
  }

  /**
   * A fake `curl` first on PATH: it logs its arguments and writes FAKE_LOCK to the `-o` file, or
   * fails like a 404 when FAKE_LOCK is unset. The real curl is never reached.
   */
  function fakeCurl(): string {
    const bin = mkdir('sdlc-images-bin-');
    fs.writeFileSync(
      path.join(bin, 'curl'),
      [
        '#!/bin/sh',
        'echo "$@" >> "$FAKE_DIR/calls"',
        'out=""; while [ $# -gt 0 ]; do [ "$1" = -o ] && out="$2"; shift; done',
        '[ -n "${FAKE_LOCK:-}" ] || exit 22',
        'printf "%s" "$FAKE_LOCK" > "$out"',
      ].join('\n'),
      { mode: 0o755 },
    );
    return bin;
  }

  function images(dir: string, args: string[], env: Record<string, string> = {}) {
    const bin = fakeCurl();
    const r = spawnSync('sh', [path.join(dir, 'platform/deploy/scripts/images.sh'), ...args], {
      encoding: 'utf8',
      env: { PATH: `${bin}:${process.env.PATH ?? ''}`, FAKE_DIR: bin, ...env },
    });
    const callsFile = path.join(bin, 'calls');
    const calls = fs.existsSync(callsFile) ? fs.readFileSync(callsFile, 'utf8').trim() : '';
    return { status: r.status, out: r.stdout.trim(), err: r.stderr, calls };
  }
  const cachedLock = (dir: string, version: string) =>
    path.join(dir, `platform/deploy/.images/v${version}.lock`);

  it('this checkout is not a release checkout: local, nothing downloaded', () => {
    const r = spawnSync('sh', [path.join(root, 'platform/deploy/scripts/images.sh'), 'mode'], {
      encoding: 'utf8',
      env: { PATH: process.env.PATH },
    });
    expect(r.status, r.stderr).toBe(0);
    // A clean checkout of a release tag is published; every other checkout is local.
    expect(['local', 'published']).toContain(r.stdout.trim());
  });

  it('a release checkout downloads the Release asset once, over HTTPS, and uses it', () => {
    const dir = tree({ pkg: '0.7.0', git: 'tagged' });
    const lock = completeLock('0.7.0');
    const first = images(dir, ['mode'], { FAKE_LOCK: lock });
    expect(first.err).toBe('');
    expect(first.out).toBe('published');
    expect(first.calls).toContain('--proto =https');
    expect(first.calls).toContain(
      'https://github.com/hoanghainh1188/governed-adlc-fw/releases/download/v0.7.0/images.lock',
    );
    expect(fs.readFileSync(cachedLock(dir, '0.7.0'), 'utf8')).toBe(lock);
    // The second time it reads the kept file: no download, and the checkout stays clean.
    const second = images(dir, ['export']);
    expect(second.calls).toBe('');
    expect(second.out.split('\n')).toEqual(lock.trim().split('\n'));
    expect(images(dir, ['mode']).out).toBe('published');
  });

  it('a failed download stops with a clear error and keeps no file (never a silent local build)', () => {
    const dir = tree({ pkg: '0.7.0', git: 'tagged' });
    const r = images(dir, ['mode']);
    expect(r.status).toBe(1);
    expect(r.out).toBe('');
    expect(r.err).toContain('could not download images.lock of the GitHub Release v0.7.0');
    expect(r.err).toContain('SDLC_IMAGES_LOCK=');
    expect(r.err).toContain('SDLC_IMAGES=local');
    expect(fs.existsSync(cachedLock(dir, '0.7.0'))).toBe(false);
    expect(fs.readdirSync(path.join(dir, 'platform/deploy/.images'))).toEqual([]);
  });

  it.each([
    ['another version', completeLock('0.6.9')],
    ['another registry', completeLock('0.7.0', 'ghcr.io/someone-else/fork')],
    ['a missing image', completeLock('0.7.0').replace(/^SDLC_IMAGE_RUNNER=.*\n/m, '')],
    ['a tag, not a digest', completeLock('0.7.0').replace(/@sha256:a+/, ':0.7.0')],
  ])('a downloaded file with %s is refused and not kept', (_, lock) => {
    const dir = tree({ pkg: '0.7.0', git: 'tagged' });
    const r = images(dir, ['mode'], { FAKE_LOCK: lock });
    expect(r.status).toBe(1);
    expect(r.err).toContain('is not complete');
    expect(fs.existsSync(cachedLock(dir, '0.7.0'))).toBe(false);
  });

  it('SDLC_IMAGES_LOCK gives the file by hand: no download; an incomplete one is refused', () => {
    const dir = tree({ pkg: '0.7.0', git: 'tagged' });
    const file = path.join(mkdir('sdlc-images-lock-'), 'images.lock');
    fs.writeFileSync(file, completeLock('0.7.0'));
    const r = images(dir, ['get', 'SANDBOX_NODE24'], { SDLC_IMAGES_LOCK: file });
    expect(r.err).toBe('');
    expect(r.out).toBe(`${PREFIX}/sandbox-node24@${digest('e')}`);
    expect(r.calls).toBe('');
    fs.writeFileSync(file, completeLock('0.6.9'));
    const bad = images(dir, ['mode'], { SDLC_IMAGES_LOCK: file });
    expect(bad.status).toBe(1);
    expect(bad.err).toContain('not a complete lock file for v0.7.0');
  });

  it('local on a branch, with a changed file or on the tag of another version: no download', () => {
    for (const git of ['untagged', 'dirty', 'other-tag'] as const) {
      const r = images(tree({ pkg: '0.7.0', git }), ['mode'], { FAKE_LOCK: completeLock('0.7.0') });
      expect(r.out, git).toBe('local');
      expect(r.calls, git).toBe('');
    }
  });

  it('a source archive (no .git) builds locally, unless SDLC_IMAGES=published', () => {
    const archive = tree({ pkg: '0.7.0' });
    expect(images(archive, ['mode']).out).toBe('local');
    const r = images(archive, ['mode'], {
      SDLC_IMAGES: 'published',
      FAKE_LOCK: completeLock('0.7.0'),
    });
    expect(r.out).toBe('published');
    expect(r.calls).toContain('/v0.7.0/images.lock');
  });

  it('SDLC_IMAGES overrides the choice; published needs a complete lock file', () => {
    const tagged = tree({ pkg: '0.7.0', git: 'tagged' });
    const local = images(tagged, ['mode'], { SDLC_IMAGES: 'local' });
    expect(local.out).toBe('local');
    expect(local.calls).toBe('');
    expect(
      images(tree({ pkg: '0.7.0', git: 'untagged' }), ['mode'], { SDLC_IMAGES: 'published' })
        .status,
    ).toBe(1);
    expect(images(tagged, ['mode'], { SDLC_IMAGES: 'yes' }).status).toBe(1);
  });

  it('get and export print the pinned references; an unknown name or a bad usage is refused', () => {
    const dir = tree({ pkg: '0.7.0', git: 'tagged' });
    const env = { FAKE_LOCK: completeLock('0.7.0') };
    expect(images(dir, ['get', 'SANDBOX_NODE24'], env).out).toBe(
      `${PREFIX}/sandbox-node24@${digest('e')}`,
    );
    expect(images(dir, ['get', 'POSTGRES'], env).status).toBe(1);
    expect(images(dir, ['export'], env).out.split('\n')).toEqual(
      completeLock('0.7.0').trim().split('\n'),
    );
    expect(images(dir, [], env).status).toBe(2);
    expect(images(dir, ['mode', 'extra'], env).status).toBe(1);
  });

  it('verify needs cosign and gh, and runs the shared check with the tag of the version', () => {
    const dir = tree({ pkg: '0.7.0', git: 'tagged' });
    const file = path.join(mkdir('sdlc-images-lock-'), 'images.lock');
    fs.writeFileSync(file, completeLock('0.7.0'));
    // A PATH without cosign and gh (they are never in /usr/bin or /bin).
    const r = spawnSync('sh', [path.join(dir, 'platform/deploy/scripts/images.sh'), 'verify'], {
      encoding: 'utf8',
      env: { PATH: '/usr/bin:/bin', SDLC_IMAGES_LOCK: file },
    });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('verify needs cosign and gh');
    expect(readDeployFile('scripts/images.sh')).toContain(
      'bash "$root/platform/tools/release/verify-images.sh" "$refs" "v$version"',
    );
  });
});

describe('V04: the README says how to verify the published images', () => {
  const start = readme.indexOf('## Verify the published images');
  const section = readme.slice(start, readme.indexOf('\n## ', start + 1));

  it('has the section, with the identity and issuer the workflow signs with', () => {
    expect(start).toBeGreaterThan(0);
    expect(section).toContain('cosign verify');
    expect(section).toContain(
      "--certificate-identity-regexp '^https://github\\.com/hoanghainh1188/governed-adlc-fw/\\.github/workflows/release-images\\.yml@'",
    );
    expect(section).toContain(
      '--certificate-oidc-issuer https://token.actions.githubusercontent.com',
    );
    expect(section).toContain('gh attestation verify');
    expect(section).toContain('--repo hoanghainh1188/governed-adlc-fw');
  });
});
