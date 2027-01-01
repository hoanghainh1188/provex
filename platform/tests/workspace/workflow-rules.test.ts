// The rules every workflow and local action follows, and the security scans of issue #7. Static
// checks: the scanners themselves run in the job `scan` (.github/workflows/scan.yml).
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

import { repoRoot } from './helpers';

const root = repoRoot();
const read = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');

interface Step {
  name?: string;
  uses?: string;
  run?: string;
  if?: string;
  with?: Record<string, unknown>;
}
interface Job {
  if?: string;
  uses?: string; // a job that calls a reusable workflow has no steps and no timeout of its own
  needs?: string | string[];
  permissions?: Record<string, string> | string;
  'timeout-minutes'?: number;
  steps?: Step[];
}
interface Workflow {
  on: Record<string, unknown>;
  permissions?: Record<string, string> | string;
  env?: Record<string, string>;
  jobs: Record<string, Job>;
}

const list = (dir: string) => fs.readdirSync(path.join(root, dir));
const workflowFiles = list('.github/workflows')
  .filter((name) => /\.ya?ml$/.test(name))
  .map((name) => `.github/workflows/${name}`);
const actionFiles = list('.github/actions').map((name) => `.github/actions/${name}/action.yml`);
const workflows = workflowFiles.map((file) => ({ file, wf: parse(read(file)) as Workflow }));
const workflow = (name: string) => parse(read(`.github/workflows/${name}`)) as Workflow;

const ci = workflow('ci.yml');
const scan = workflow('scan.yml');
const scanSteps = scan.jobs.scan?.steps ?? [];
const scanRuns = scanSteps.map((s) => s.run ?? '').join('\n');
const filters = parse(
  ci.jobs.changes?.steps?.map((s) => s.with?.filters).find((f) => typeof f === 'string') ?? '',
) as Record<string, string[]>;

describe('rules of every workflow and local action', () => {
  it.each([...workflowFiles, ...actionFiles])(
    '%s pins third-party actions to a commit SHA, with the tag in a comment',
    (file) => {
      const uses = read(file)
        .split('\n')
        .filter((line) => /^\s*(- )?uses:/.test(line) && !/uses: \.\//.test(line));
      for (const line of uses)
        expect(line).toMatch(/uses: [\w.-]+\/[\w./-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/);
    },
  );

  it.each(workflows)('$file reads only, and never runs on pull_request_target', ({ wf }) => {
    expect(wf.permissions).toEqual({ contents: 'read' });
    expect(Object.keys(wf.on)).not.toContain('pull_request_target');
    for (const job of Object.values(wf.jobs)) {
      const granted = job.permissions ?? {};
      expect(typeof granted).toBe('object');
      for (const access of Object.values(granted)) expect(access).toBe('read');
    }
  });

  it.each(workflows)('$file never pushes, and its checkouts keep no token on disk', ({ wf }) => {
    for (const step of Object.values(wf.jobs).flatMap((job) => job.steps ?? [])) {
      expect(step.run ?? '').not.toContain('git push');
      if (step.uses?.startsWith('actions/checkout@'))
        expect(step.with?.['persist-credentials']).toBe(false);
    }
  });

  it.each(workflows)('$file sets a timeout on every job', ({ wf }) => {
    for (const [name, job] of Object.entries(wf.jobs)) {
      if (job.uses) expect(job.uses, name).toMatch(/^\.\/\.github\/workflows\/[\w-]+\.yml$/);
      else expect(job['timeout-minutes'], name).toBeGreaterThan(0);
    }
  });

  it('Dependabot keeps the pinned actions, npm and Cargo current', () => {
    const { updates } = parse(read('.github/dependabot.yml')) as {
      updates: { 'package-ecosystem': string; directory?: string; directories?: string[] }[];
    };
    const of = (ecosystem: string) => updates.find((u) => u['package-ecosystem'] === ecosystem);
    expect(of('github-actions')?.directories).toEqual(['/', '/.github/actions/*']);
    expect(of('npm')?.directory).toBe('/');
    expect(of('cargo')?.directory).toBe('/');
  });

  it('Dependabot proposes the OpenTelemetry packages as one group, major versions included', () => {
    const { updates } = parse(read('.github/dependabot.yml')) as {
      updates: { 'package-ecosystem': string; groups?: Record<string, unknown> }[];
    };
    const groups = updates.find((u) => u['package-ecosystem'] === 'npm')?.groups ?? {};
    // A package goes to the first group that matches it.
    expect(Object.keys(groups)[0]).toBe('opentelemetry');
    expect(groups.opentelemetry).toEqual({ patterns: ['@opentelemetry/*'] });
  });

  it('Dependabot proposes age-encryption on its own: its version is a decision (ADR-M76 §2.1)', () => {
    const { updates } = parse(read('.github/dependabot.yml')) as {
      updates: { 'package-ecosystem': string; groups?: Record<string, unknown> }[];
    };
    const groups = updates.find((u) => u['package-ecosystem'] === 'npm')?.groups ?? {};
    expect(groups['npm-minor']).toMatchObject({ 'exclude-patterns': ['age-encryption'] });
  });

  it('CODEOWNERS names an owner for every file', () => {
    expect(read('.github/CODEOWNERS')).toMatch(/^\*\s+@[\w-]+$/m);
  });
});

describe('security scans', () => {
  it('scan every pull request, and main once a week', () => {
    expect(ci.jobs.scan?.uses).toBe('./.github/workflows/scan.yml');
    expect(ci.jobs.scan).not.toHaveProperty('if');
    expect(scan.on).toHaveProperty('schedule');
    expect(Object.keys(scan.jobs)).toEqual(['scan']);
  });

  it('a manual run on a branch needs no filter: the filter would fetch main without a token', () => {
    const filter = ci.jobs.changes?.steps?.find((s) => s.uses?.startsWith('dorny/paths-filter@'));
    expect(filter?.if).toBe("github.event_name == 'pull_request'");
    // Without the filter's outputs, everything that reads one runs because of the event.
    const conditions = Object.values(ci.jobs)
      .flatMap((job) => [job.if, ...(job.steps ?? []).map((s) => s.if)])
      .filter((condition) => condition?.includes('needs.changes.outputs.'));
    expect(conditions.length).toBeGreaterThan(3);
    for (const condition of conditions)
      expect(condition).toMatch(/ \|\| github\.event_name == 'workflow_dispatch'$/);
  });

  it('ci-ok waits for every job and checks its result', () => {
    const others = Object.keys(ci.jobs).filter((name) => name !== 'ci-ok');
    expect(new Set(ci.jobs['ci-ok']?.needs)).toEqual(new Set(others));
    const script = ci.jobs['ci-ok']?.steps?.map((s) => s.run ?? '').join('\n');
    for (const name of others) expect(script).toContain(`needs.${name}.result`);
  });

  it('the Markdown links are checked on every pull request, with the command of just check (#22)', () => {
    // On every pull request: any file can be the target of a link, so no path filter is safe.
    const step = scanSteps.find((s) => s.run?.includes('check-links'));
    expect(step?.run).toBe('scripts/check-links.sh');
    expect(step?.if).toBe('${{ !cancelled() }}');
    const justfile = read('justfile');
    expect(justfile).toMatch(/^check:.* check-links\b/m);
    expect(justfile).toMatch(/^check-links:\n {4}scripts\/check-links\.sh$/m);
    const { scripts } = JSON.parse(read('package.json')) as { scripts: Record<string, string> };
    expect(scripts.check).toContain('pnpm check:links');
    expect(scripts['check:links']).toBe('node --test scripts/check-links.test.mjs');
  });

  it('the blocking thresholds are in the env of scan.yml only', () => {
    expect(scan.env).toMatchObject({
      PNPM_AUDIT_BLOCK_SEVERITY: 'high',
      TRIVY_BLOCK_SEVERITY: 'CRITICAL',
      SEMGREP_BLOCK_SEVERITY: 'ERROR',
    });
    expect(scanRuns).toContain('--audit-level "$PNPM_AUDIT_BLOCK_SEVERITY"');
    expect(scanRuns).toContain('--severity "$TRIVY_BLOCK_SEVERITY" --exit-code 1');
    expect(scanRuns).toContain('--severity "$SEMGREP_BLOCK_SEVERITY" --error');
    expect(scanRuns).not.toMatch(/(--severity|--audit-level)[ =]"?[a-zA-Z]/);
  });

  it('every scanner runs even when an earlier one failed', () => {
    const scanners = [
      'gitleaks',
      'actionlint',
      'cargo deny',
      'pnpm audit',
      'trivy',
      'semgrep scan',
    ];
    for (const tool of scanners) {
      const steps = scanSteps.filter((s) => s.run?.includes(tool));
      expect(steps, tool).not.toEqual([]);
      for (const step of steps) expect(step.if, tool).toContain('!cancelled()');
    }
  });

  it('downloads are checked against a pinned SHA-256, images pinned by digest', () => {
    for (const tool of ['TRIVY', 'ACTIONLINT'])
      expect(scan.env?.[`${tool}_SHA256`]).toMatch(/^[0-9a-f]{64}$/);
    expect(scanRuns.match(/curl /g)).toHaveLength(scanRuns.match(/sha256sum -c -/g)?.length ?? 0);
    expect(scan.env?.SEMGREP_IMAGE).toMatch(/@sha256:[0-9a-f]{64}$/);
    // One Gitleaks pin for CI and the runner (ADR-M93).
    expect(scanRuns).toContain('sh platform/deploy/scripts/gitleaks.sh');
  });

  it('cargo-deny has one version in CI and in the sandbox image', () => {
    const tools = [ci, scan].flatMap((wf) =>
      Object.values(wf.jobs)
        .flatMap((job) => job.steps ?? [])
        .flatMap((s) => (typeof s.with?.tool === 'string' ? [s.with.tool] : [])),
    );
    const image = /cargo-deny@\d+\.\d+\.\d+/.exec(read('engine/docker/rust/Dockerfile'))?.[0];
    expect(tools).toEqual([image, image]);
  });

  it('cargo-deny and pnpm audit run when their inputs change', () => {
    for (const file of ['engine/**', 'Cargo.toml', 'Cargo.lock', 'deny.toml'])
      expect(filters['cargo-deny'], file).toContain(file);
    for (const file of ['**/package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml'])
      expect(filters['npm-audit'], file).toContain(file);
  });
});

describe('a pull request that only changes contracts/', () => {
  // The platform signs and parses contracts with this package (#113), so its checks must run.
  it('starts ts and the short job, not the Rust jobs', () => {
    const areas = Object.entries(filters)
      .filter(([, globs]) => globs.some((glob) => glob.startsWith('contracts/')))
      .map(([name]) => name);
    expect(areas).toEqual(['contracts', 'ts']);
  });

  it('still gets every check of the contracts, in the job parity', () => {
    const runs = ci.jobs.parity?.steps?.map((s) => s.run) ?? [];
    expect(runs).toContain('pnpm check:contracts');
    expect(runs).toContain('pnpm --filter @provex/contracts check:parity');
    expect(runs).toContain(
      'cargo test --locked -p provex-contract -p provex-contract-codegen -p provex-governed',
    );
  });
});
