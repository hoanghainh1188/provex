// H04 (ADR-M93 §2.1): one Gitleaks pin. The runner's secret scan uses the version and SHA-256 of
// `platform/deploy/scripts/gitleaks.sh`; the runner image and the CI job that runs the runner
// in-process get Gitleaks from that script.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

import { repoRoot } from '../workspace/helpers';

const root = repoRoot();
const read = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');
const script = read('platform/deploy/scripts/gitleaks.sh');
const ci = parse(read('.github/workflows/ci.yml')) as {
  jobs: Record<string, { steps: { run?: string }[] }>;
};

describe('H04: the Gitleaks pin of the runner', () => {
  it('the script pins a version and checks a SHA-256 for each platform', () => {
    expect(/^VERSION=(\S+)$/m.exec(script)?.[1]).toMatch(/^\d+\.\d+\.\d+$/);
    // Four platforms, each with its own SHA-256 check.
    expect(script.match(/sha=[0-9a-f]{64}/g)).toHaveLength(4);
    expect(script).toContain('SHA-256 mismatch');
  });

  it('the runner image installs Gitleaks from the script', () => {
    const dockerfile = read('platform/apps/runner/Dockerfile');
    expect(dockerfile).toContain('COPY platform/deploy/scripts/gitleaks.sh');
    expect(dockerfile).toContain('/usr/local/bin/gitleaks');
    expect(read('platform/apps/runner/Dockerfile.dockerignore')).toContain(
      '!platform/deploy/scripts/gitleaks.sh',
    );
  });

  it("the CI job ts puts the script's Gitleaks on PATH and in SDLC_RUNNER_GITLEAKS_PATH", () => {
    const runs = ci.jobs.ts!.steps.map((s) => s.run ?? '').join('\n');
    expect(runs).toContain('gitleaks="$(sh platform/deploy/scripts/gitleaks.sh)"');
    expect(runs).toContain('dirname "$gitleaks" >> "$GITHUB_PATH"');
    expect(runs).toContain('SDLC_RUNNER_GITLEAKS_PATH=$gitleaks');
  });
});
