// Static checks of the trial's scripts: what a run would only show after a build of minutes.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const repo = join(here, '../..');
const GUIDE = 'engine/docs/local-trial.md';
const scripts = readdirSync(here).filter((name) => name.endsWith('.sh'));
const read = (name: string) => readFileSync(join(here, name), 'utf8');

test('no Python of our own (ADR-C01 D2)', () => {
  const files = readdirSync(here, { recursive: true, encoding: 'utf8' });
  assert.deepEqual(files.filter((name) => name.endsWith('.py')), []);
  for (const name of scripts) assert.doesNotMatch(read(name), /python3/, name);
  assert.doesNotMatch(readFileSync(join(repo, GUIDE), 'utf8'), /python3|fake_github\.py/);
});

test('every repository path the scripts use exists', () => {
  const missing: string[] = [];
  for (const name of scripts) {
    for (const [, path = ''] of read(name).matchAll(/"\$(?:REPO|HERE)\/([\w./-]+)"/g)) {
      const base = read(name).includes(`"$HERE/${path}"`) ? here : repo;
      if (!path.startsWith('target/') && !existsSync(join(base, path))) missing.push(`${name}: ${path}`);
    }
    for (const [path] of read(name).matchAll(/[\w./-]*docs\/[\w./-]+\.md/g))
      if (!existsSync(join(repo, path))) missing.push(`${name}: ${path}`);
  }
  assert.deepEqual(missing, []);
});

test('the links and script names of the walkthrough exist', () => {
  const guide = readFileSync(join(repo, GUIDE), 'utf8');
  const links = [...guide.matchAll(/\]\((?!https?:)([^)#]+)/g)].map(([, link = '']) => join(repo, 'engine/docs', link));
  const commands = [...guide.matchAll(/scripts\/trial\/[\w./-]*\w/g)].map(([path]) => join(repo, path));
  assert.ok(links.length > 0 && commands.length > 0);
  assert.deepEqual([...links, ...commands].filter((path) => !existsSync(path)), []);
});

test('up.sh has a mode file for each model, and publishes ports on loopback only', () => {
  const up = read('up.sh');
  const [, models = ''] = /usage: up\.sh \[([\w|]+)\]/.exec(up) ?? [];
  assert.deepEqual(models.split('|').filter((model) => !existsSync(join(here, `mode-${model}.toml`))), []);
  const ports = [...up.matchAll(/^docker run .* -p (\S+)/gm)].map(([, port = '']) => port.replaceAll('"', ''));
  assert.equal(ports.length, 2);
  for (const port of ports) assert.match(port, /^127\.0\.0\.1:/);
});

/** Runs a script with a `curl` that records each body and answers with one open PR and MR. */
function runWithFakeCurl(t: TestContext, script: string, args: string[]): any[] {
  const work = mkdtempSync(join(tmpdir(), 'provex-trial-'));
  t.after(() => rmSync(work, { recursive: true, force: true }));
  writeFileSync(join(work, 'env.sh'), 'export AEGIS_GITHUB_WEBHOOK_SECRET=s AEGIS_GITLAB_WEBHOOK_TOKEN=t\n');
  writeFileSync(
    join(work, 'curl'),
    `#!/bin/sh
while [ $# -gt 0 ]; do
  [ "$1" = --data-binary ] && printf '%s\\n' "$2" >> "${work}/bodies"
  shift
done
echo '{"head":{"ref":"agent/x"},"source_branch":"agent/x"}'
`,
  );
  chmodSync(join(work, 'curl'), 0o755);
  execFileSync(join(here, script), args, {
    env: { ...process.env, PATH: `${work}:${process.env.PATH}`, AEGIS_TRIAL_DIR: work },
  });
  const lines = readFileSync(join(work, 'bodies'), 'utf8').trim().split('\n');
  return lines.map((line) => JSON.parse(line));
}

test('send-review.sh sends the review as given, then its webhook', (t) => {
  const text = 'Keep "runes" $HOME `x`\nđủ';
  const [review, hook] = runWithFakeCurl(t, 'send-review.sh', ['100', text, 'a.go', '9', "it's --why"]);
  assert.deepEqual(review, {
    event: 'REQUEST_CHANGES',
    body: text,
    comments: [{ path: 'a.go', line: 9, body: "it's --why" }],
  });
  assert.equal(hook.pull_request.number, 100);
  assert.equal(hook.pull_request.head.ref, 'agent/x');
  assert.deepEqual(runWithFakeCurl(t, 'send-review.sh', ['100', '--text'])[0].comments, []);
});

test('send-gitlab-review.sh sends the note with /aegis fix, then its webhook', (t) => {
  const [note, hook] = runWithFakeCurl(t, 'send-gitlab-review.sh', ['1', 'Why "this"?', 'a.go', '9']);
  assert.deepEqual(note, { body: 'Why "this"?\n\n/aegis fix', path: 'a.go', line: 9 });
  assert.equal(hook.merge_request.source_branch, 'agent/x');
});
