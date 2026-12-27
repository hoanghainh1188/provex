import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkLicenses, listLicensedFiles, thirdPartyPaths } from './check-licenses.mjs';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const apacheText = readFileSync(join(repoRoot, 'LICENSE'), 'utf8');

const GOOD = {
  LICENSE: apacheText,
  NOTICE: 'ProvEx\nCopyright 2026 Someone\n',
  'handbook/LICENSE.md': 'Creative Commons Attribution 4.0 International (CC BY 4.0)\n',
  'package.json': '{"license":"Apache-2.0"}',
  'Cargo.toml': '[workspace.package]\nlicense = "Apache-2.0"\n',
  'engine/crates/a/Cargo.toml': '[package]\nname = "a"\nlicense.workspace = true\n',
};

/** A temporary tree: GOOD with `changes` applied (null removes a file). */
function makeTree(t, changes) {
  const root = mkdtempSync(join(tmpdir(), 'provex-licenses-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const files = Object.entries({ ...GOOD, ...changes }).filter(([, text]) => text !== null);
  for (const [path, text] of files) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

/** Problems found in such a tree once it is a Git repository. */
function problemsWith(t, changes) {
  const root = makeTree(t, changes);
  execFileSync('git', ['init', '-q'], { cwd: root });
  return checkLicenses(root, listLicensedFiles(root));
}

test('this repository has no license problem', () => {
  const files = listLicensedFiles(repoRoot);
  assert.ok(files.includes('package.json') && files.includes('Cargo.toml'));
  assert.deepEqual(checkLicenses(repoRoot, files), []);
});

test('a complete tree passes', (t) => {
  assert.deepEqual(problemsWith(t, {}), []);
});

const LABEL = 'org.opencontainers.image.licenses';

test('accepts test fixtures, inherited licenses and Apache-2.0 or absent image labels', (t) => {
  const changes = {
    'tests/fixtures/a/package.json': '{"license":"MIT"}',
    'engine/crates/a/Cargo.toml': '[package]\nlicense = { workspace = true }\n',
    'platform/a/Dockerfile': `LABEL ${LABEL}="Apache-2.0"\n`,
    'platform/b/Dockerfile': 'FROM scratch\n',
    '.github/workflows/release.yml': `labels: |\n  ${LABEL}=Apache-2.0\n`,
  };
  assert.deepEqual(problemsWith(t, changes), []);
});

const thirdParty = (...rows) => `# Import plan

| \`platform/listed-elsewhere/\` | MIT |

### Third-party material

| Path | License | Notes |
|---|---|---|
${rows.join('\n')}

## Next section

| \`platform/after/\` | MIT |
`;

test('exempts exactly the paths of the third-party table in design/IMPORT.md', (t) => {
  const mit = '{"license":"MIT"}';
  const problems = problemsWith(t, {
    'design/IMPORT.md': thirdParty('| `vendor/lib/` | MIT | |', '| `vendor/one/package.json` | MIT | |', '| `vendor/blank/` | | |'),
    'vendor/lib/package.json': mit,
    'vendor/lib/deep/Cargo.toml': '[package]\nlicense = "MIT"\n',
    'vendor/one/package.json': mit,
    'vendor/library/package.json': mit,
    'vendor/blank/package.json': mit,
    'platform/listed-elsewhere/package.json': mit,
    'platform/after/package.json': mit,
  });
  assert.deepEqual(problems.map((p) => p.split(': ')[0]).sort(), [
    'platform/after/package.json',
    'platform/listed-elsewhere/package.json',
    'vendor/blank/package.json',
    'vendor/library/package.json',
  ]);
});

test('this repository lists its third-party paths where the check reads them', () => {
  assert.ok(thirdPartyPaths(repoRoot).includes('engine/crates/aegis-web/static/fonts/'));
});

test('the command exits 1 and names the problem, or exits 0', (t) => {
  for (const [notice, status] of [[null, 1], [GOOD.NOTICE, 0]]) {
    const root = makeTree(t, { NOTICE: notice, 'scripts/x': '' });
    execFileSync('git', ['init', '-q'], { cwd: root });
    copyFileSync(join(repoRoot, 'scripts/check-licenses.mjs'), join(root, 'scripts/check-licenses.mjs'));
    const run = spawnSync(process.execPath, [join(root, 'scripts/check-licenses.mjs')], { encoding: 'utf8' });
    assert.equal(run.status, status, run.stderr);
    assert.match(status ? run.stderr : run.stdout, status ? /^FAIL NOTICE: missing$/m : /^ok /);
  }
});

const FAILURES = [
  ['NOTICE is missing', { NOTICE: null }, 'NOTICE'],
  ['NOTICE has no copyright line', { NOTICE: 'ProvEx\n' }, 'NOTICE'],
  ['LICENSE is missing', { LICENSE: null }, 'LICENSE'],
  ['LICENSE is MIT', { LICENSE: 'MIT License\n' }, 'LICENSE'],
  ['LICENSE is cut short', { LICENSE: apacheText.slice(0, 2000) }, 'LICENSE'],
  ['the handbook license is not CC BY 4.0', { 'handbook/LICENSE.md': 'Apache-2.0\n' }, 'handbook/LICENSE.md'],
  ['a package is still MIT', { 'platform/a/package.json': '{"license":"MIT"}' }, 'platform/a/package.json'],
  ['a manifest is not valid JSON', { 'platform/a/package.json': '{"license":' }, 'platform/a/package.json'],
  ['a manifest is not a JSON object', { 'platform/a/package.json': 'null' }, 'platform/a/package.json'],
  ['a package has no license', { 'platform/a/package.json': '{}' }, 'platform/a/package.json'],
  ['a package template is MIT', { 'platform/a/package.template.json': '{"license":"MIT"}' }, 'platform/a/package.template.json'],
  ['an image label is MIT', { 'platform/a/Dockerfile': `LABEL ${LABEL}="MIT"\n` }, 'platform/a/Dockerfile'],
  ['a workflow labels an image MIT', { '.github/workflows/r.yml': `  ${LABEL}=MIT\n` }, '.github/workflows/r.yml'],
  ['the workspace is MIT', { 'Cargo.toml': '[workspace.package]\nlicense = "MIT"\n' }, 'Cargo.toml'],
  ['a crate is MIT', { 'engine/crates/a/Cargo.toml': '[package]\nlicense = "MIT"\n' }, 'engine/crates/a/Cargo.toml'],
  [
    'only a dependency table names the license',
    { 'engine/crates/a/Cargo.toml': '[package]\nname = "a"\n[package.metadata.x]\nlicense = "Apache-2.0"\n' },
    'engine/crates/a/Cargo.toml',
  ],
];

for (const [name, changes, path] of FAILURES) {
  test(`fails when ${name}`, (t) => {
    const problems = problemsWith(t, changes);
    assert.equal(problems.length, 1, problems.join('\n'));
    assert.ok(problems[0].startsWith(`${path}: `), problems[0]);
  });
}
