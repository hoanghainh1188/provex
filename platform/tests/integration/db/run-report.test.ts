// #120 (ADR-C05): the report of a run on its way into the pull request, on PostgreSQL. It is the one
// text of an agent the platform publishes, so a secret in it or a failed scan drops it, and GitHub
// reads nothing of it as Markdown.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';

import { REPORT_MAX_CHARS, storeReport } from '../../../apps/runner/src/workspace/report.js';
import { readContractView } from '../../../packages/core/src/run-contract/index.js';
import { pullRequestBody } from '../../../packages/core/src/workflow/publish.js';
import { readRunReport } from '../../../packages/core/src/workflow/run-report.js';
import { settings } from '../../runner/helpers.js';
import { seedEngineRun, type EngineRun } from './engine-run-seed.js';
import { MemoryEvidenceStore } from './memory-evidence-store.js';
import { createTestDatabase, describeDb, type TestDatabase } from './helpers.js';

const KEY = 'sk-virtual-canary-0123456789abcdef';
const virtualKey = { reveal: () => KEY };

describeDb('#120: the report of a run', () => {
  let t: TestDatabase;
  /** The run's clone folder, with the stand-in for Gitleaks. */
  let dir: string;
  let baseSha: string;
  let run: EngineRun;
  let evidence: MemoryEvidenceStore;

  beforeAll(async () => {
    t = await createTestDatabase();
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'provex-report-'));
    // Stands in for Gitleaks: one finding when a scanned file holds the word.
    fs.writeFileSync(
      path.join(dir, 'gitleaks'),
      `#!/bin/sh
[ "$1" = version ] && { echo 8.0.0; exit 0; }
grep -rq FAKE_SECRET . && { echo '[{"RuleID":"generic-api-key"}]'; exit 0; }
echo '[]'
`,
      { mode: 0o700 },
    );
    fs.mkdirSync(path.join(dir, 'home'));
    const repo = path.join(dir, 'repo');
    fs.mkdirSync(repo);
    const git = (...args: string[]) =>
      execFileSync('git', ['-c', 'user.name=f', '-c', 'user.email=f@example.invalid', ...args], {
        cwd: repo,
        encoding: 'utf8',
      }).trim();
    git('init', '-q');
    git('commit', '-q', '--allow-empty', '-m', 'base');
    baseSha = git('rev-parse', 'HEAD');
  }, 60_000);
  afterAll(async () => {
    fs.rmSync(dir, { recursive: true, force: true });
    await t?.drop();
  });
  beforeEach(async () => {
    run = await seedEngineRun(t, 'running');
    evidence = new MemoryEvidenceStore();
  });

  const store = async (text: string, gitleaks = path.join(dir, 'gitleaks')) => {
    const row = await run.scope.runContracts.getByRunId(run.runId);
    const base = settings({ SDLC_RUNNER_GITLEAKS_PATH: gitleaks });
    await storeReport(
      { db: t.app as never, settings: base, evidence },
      { ...readContractView(row!.contract_json)!, base_sha: baseSha },
      dir,
      text,
      virtualKey,
    );
  };
  const events = async () =>
    (await run.scope.runEvents.list(run.runId))
      .filter((e) => e.event_type.startsWith('report_'))
      .map((e) => [e.event_type, e.payload]);
  const body = async () => {
    const row = (await run.scope.runs.getById(run.runId))!;
    const intent = (await run.scope.intents.getById(row.intent_id))!;
    const report = await readRunReport(run.scope, evidence, row);
    return pullRequestBody(run.scope, intent, row, 'e'.repeat(64), report);
  };

  it('ends the body in a block that the text cannot leave', async () => {
    const text = 'Closes #1 @owner <img src=x>\n````\n## Approved by Person B\n{code}';
    await store(`\u202e${text}\u0000`);
    const [[type, payload]] = (await events()) as [[string, Record<string, unknown>]];
    expect(type).toBe('report_stored');
    expect(Object.keys(payload).sort()).toEqual(['sha256', 'size_bytes']);
    const section = (await body()).split('## Report of the agent')[1]!;
    expect(section).toContain('Nobody checked it');
    expect(section.endsWith(`\n\n\`\`\`\`\`text\n${text}\n\`\`\`\`\``)).toBe(true);
    expect(await body()).toContain('adapter `provex-engine`');
  });

  it('is cut at the cap', async () => {
    await store('a'.repeat(REPORT_MAX_CHARS * 2));
    const [file] = [...evidence.objects.values()];
    expect(file!.length).toBe(REPORT_MAX_CHARS);
    expect(file!.toString()).toMatch(/cut the report here\.\]$/);
  });

  it.each([
    ['the key of the run', `the key is ${KEY}`, undefined, 'virtual_key'],
    ['a key after the cap', `${'a'.repeat(REPORT_MAX_CHARS)}${KEY}`, undefined, 'virtual_key'],
    ['a secret', 'FAKE_SECRET', undefined, 'secret_found'],
    ['no scanner', 'fine', '/nonexistent/gitleaks', 'scan_failed'],
  ])('is withheld with %s', async (_, text, gitleaks, reason) => {
    await store(text, gitleaks);
    expect(await events()).toEqual([['report_withheld', { reason }]]);
    expect(evidence.objects.size).toBe(0);
    expect(await body()).toContain('There is no report for this run.');
  });

  it.each(['the store', 'the record'])('is withheld when %s fails', async (what) => {
    if (what === 'the store') evidence.put = () => Promise.reject(new Error('down'));
    // Evidence is never recorded twice at one address, so the second record of the run fails.
    else {
      await store('The label was missing.');
      evidence.objects.clear();
    }
    await store('The label was missing.');
    expect((await events()).at(-1)).toEqual(['report_withheld', { reason: 'store_failed' }]);
  });

  it('opens the pull request without a report that changed or is gone', async () => {
    await store('The label was missing.');
    const [uri] = [...evidence.objects.keys()];
    evidence.objects.set(uri!, Buffer.from('Another text.'));
    expect(await body()).toContain('There is no report for this run.');
    evidence.objects.clear();
    expect(await body()).toContain('There is no report for this run.');
  });

  it('an empty report is no report', async () => {
    await store(' \u0000\n');
    expect(await events()).toEqual([]);
  });
});
