// The npm package `@hoanghainh/governed-adlc` (task V05, design/ADR-M72, ADR-M100): static checks of its template and
// its build and check scripts. The package itself is built, packed, installed and run by
// `pnpm cli:pack-check` (part of `pnpm check`). The publish workflow comes with #9.
import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { repoRoot } from '../workspace/helpers';

const root = repoRoot();
const read = (file: string): string => fs.readFileSync(path.join(root, file), 'utf8');

const template = JSON.parse(read('platform/apps/cli/npm/package.template.json')) as Record<
  string,
  unknown
>;

describe('package template', () => {
  it('names the package and its one command, adlc (ADR-M100; sdlc removed in v0.10.0)', () => {
    expect(template.name).toBe('@hoanghainh/governed-adlc');
    expect(template.bin).toEqual({ adlc: 'bin/adlc.cjs' });
    expect(template.license).toBe('Apache-2.0');
    expect(template.engines).toEqual({ node: '>=24 <25' });
  });

  it('has no dependencies: everything is bundled', () => {
    for (const key of ['dependencies', 'optionalDependencies', 'peerDependencies', 'scripts']) {
      expect(template[key]).toBeUndefined();
    }
  });

  it('allows only the bundle, the shipped defaults and the notices (npm adds the rest)', () => {
    expect(template.files).toEqual([
      'bin/adlc.cjs',
      'defaults/project-config.default.yaml',
      'THIRD-PARTY-NOTICES',
    ]);
  });

  it('publishes publicly with provenance', () => {
    expect(template.publishConfig).toEqual({ access: 'public', provenance: true });
  });

  it('is never a workspace package (pnpm-workspace.yaml globs one level under apps/)', () => {
    expect(fs.existsSync(path.join(root, 'platform/apps/cli/npm/package.json'))).toBe(false);
  });
});

describe('build and check scripts', () => {
  const build = read('platform/tools/cli-package/build.mjs');
  const check = read('platform/tools/cli-package/check.mjs');

  it('bundle without source maps and refuse a version mismatch and unknown licences', () => {
    expect(build).toContain('sourcemap: false');
    expect(build).toContain('version mismatch');
    expect(build).toContain('ALLOWED_LICENCES');
  });

  it('the check packs, scans and installs into an empty folder, and never publishes', () => {
    expect(check).toContain("'--dry-run'");
    expect(check).toContain("'install', '-g', '--prefix'");
    expect(check).toContain("['--version']");
    expect(check).not.toMatch(/['"]publish['"]/);
  });

  it('pnpm cli:pack-check builds then checks', () => {
    const pkg = JSON.parse(read('package.json')) as {
      scripts: Record<string, string>;
      devDependencies: Record<string, string>;
    };
    expect(pkg.scripts['cli:pack']).toBe(
      'tsc -b platform/apps/cli && node platform/tools/cli-package/build.mjs',
    );
    expect(pkg.scripts['cli:pack-check']).toBe(
      'pnpm cli:pack && node platform/tools/cli-package/check.mjs',
    );
    expect(pkg.devDependencies.rolldown).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it('the build output is never committed', () => {
    expect(read('.gitignore')).toContain('platform/apps/cli/npm-dist/');
  });
});
