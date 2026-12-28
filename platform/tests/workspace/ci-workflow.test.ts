// D-08 A09: every pull request runs the platform's checks. In this repository the job `ts` runs
// `pnpm check`, the same command as `just check`. The scanners and the rules of every workflow are
// in workflow-rules.test.ts; the release workflows come with #9; the suites that need Docker or a
// database run by hand (platform/DEVELOPMENT.md).
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

import { repoRoot } from './helpers';

const root = repoRoot();
const read = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');
const ci = parse(read('.github/workflows/ci.yml')) as {
  jobs: Record<string, { steps: { run?: string; with?: { filters?: string } }[] }>;
};
const scripts = (JSON.parse(read('package.json')) as { scripts: Record<string, string> }).scripts;
const steps = (script: string) => scripts[script]?.split(' && ') ?? [];

describe('AC1: build, types, lint, format and unit tests run on every PR', () => {
  it('the ts job installs from the lockfile, then runs every check', () => {
    const runs = ci.jobs.ts?.steps.map((s) => s.run) ?? [];
    const install = runs.indexOf('pnpm install --frozen-lockfile');
    expect(install).toBeGreaterThanOrEqual(0);
    expect(runs.indexOf('pnpm check')).toBeGreaterThan(install);
    expect(read('justfile')).toMatch(/^check-ts:\n.*\n {4}pnpm check$/m);
  });

  it('pnpm check runs the platform checks', () => {
    expect(steps('check')).toContain('pnpm check:platform');
    expect(steps('check:platform')).toEqual([
      'pnpm build',
      'pnpm typecheck',
      'pnpm lint',
      'pnpm format:check',
      'pnpm test',
      'pnpm cli:pack-check',
    ]);
  });

  it('the ts job runs when a file changes that the platform checks read', () => {
    const filters = ci.jobs.changes?.steps.flatMap((s) => s.with?.filters ?? []).join('\n') ?? '';
    const { ts } = parse(filters) as { ts: string[] };
    for (const file of [
      'platform/**',
      'handbook/**',
      'design/**',
      '.claude/settings.json',
      '.gitignore',
      '.npmrc',
      '.prettierignore',
      '.prettierrc.json',
      '*.md',
      '*.mjs',
      '*.ts',
      'justfile',
      'tsconfig*.json',
    ])
      expect(ts, file).toContain(file);
  });
});

describe('A06: database integration tests', () => {
  it('pnpm test:db uses a throw-away container and requires a database', () => {
    const script = fs.readFileSync(path.join(root, 'platform/deploy/scripts/test-db.sh'), 'utf8');
    expect(script).toContain('SDLC_REQUIRE_DB=1');
    expect(script).toContain('-p 127.0.0.1::5432');
    expect(script).toContain('postgres/init:/docker-entrypoint-initdb.d:ro');
    expect(script).toContain('SDLC_TEST_DB_DOCKER_HOST');
    expect(script).toMatch(/trap cleanup EXIT/);
    const rootless = fs.readFileSync(
      path.join(root, 'platform/deploy/scripts/test-rootless-docker.sh'),
      'utf8',
    );
    expect(rootless).toContain('SDLC_TEST_DB_DOCKER_HOST');
    expect(rootless).toContain('containerd-snapshotter');
  });

  it('H07 live runner helpers stay AuthZ-safe (internal networks; no knowledge-db bind/port)', () => {
    const helpers = fs.readFileSync(
      path.join(root, 'platform/tests/integration/runner/live-helpers.ts'),
      'utf8',
    );
    expect(helpers).toContain("docker('network', 'create', '--internal', name)");
    for (const file of ['egress.test.ts', 'provision.test.ts'] as const) {
      const text = fs.readFileSync(
        path.join(root, 'platform/tests/integration/runner', file),
        'utf8',
      );
      expect(text).toContain('createInternalNetwork');
      expect(text).not.toMatch(/network',\s*'create',\s*[a-zA-Z.]+\)/);
    }
    const toolDocs = fs.readFileSync(
      path.join(root, 'platform/tests/integration/runner/tool-docs.test.ts'),
      'utf8',
    );
    expect(toolDocs).toContain('psqlIn');
    expect(toolDocs).toMatch(/docker\(\s*'create'/);
    expect(toolDocs).toMatch(/docker\(\s*'cp'/);
    expect(toolDocs).not.toContain('127.0.0.1::5432');
    expect(toolDocs).not.toContain('knowledge-db/init:/docker-entrypoint-initdb.d');
  });
});
