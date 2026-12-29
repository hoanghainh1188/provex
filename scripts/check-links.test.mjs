// The link check runs the pinned lychee on small Git repositories, so these tests need the network
// once: scripts/check-links.sh downloads lychee into its cache.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('check-links.sh', import.meta.url));

const GOOD = {
  'README.md': '# Home\n\n[list](docs/adr.md#4-danh-sách-đóng-băng) [code](src/main.rs) [dir](docs/)\n',
  'docs/adr.md': '# ADR\n\n## 4. Danh sách đóng băng\n\n<a id="rules"></a>\n\n[up](../README.md#home) [id](#rules)\n',
  'src/main.rs': 'fn main() {}\n',
};

/** Runs the check on a Git repository with GOOD and `changes` (null leaves a file out). */
function check(t, changes = {}, { env = {}, prepare = () => {} } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'provex-links-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  execFileSync('git', ['init', '-q'], { cwd: root });
  for (const [path, text] of Object.entries({ ...GOOD, ...changes })) {
    if (text === null) continue;
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  execFileSync('git', ['add', '-A'], { cwd: root });
  prepare(root);
  const run = spawnSync('sh', [script, root], { encoding: 'utf8', env: { ...process.env, ...env } });
  return { status: run.status, output: run.stdout + run.stderr };
}

/** The check fails, and its output names what is broken. */
function assertBroken({ status, output }, pattern) {
  assert.equal(status, 2, output); // lychee's code for broken links, not a failed download
  assert.match(output, pattern);
}

test('passes on good paths, folders, HTML anchors and Vietnamese heading anchors', (t) => {
  const { status, output } = check(t);
  assert.equal(status, 0, output);
});

test('fails on a broken path', (t) => {
  assertBroken(check(t, { 'docs/new.md': '[x](missing.md)\n' }), /docs\/missing\.md/);
});

test('fails when a linked file that is not Markdown was removed', (t) => {
  assertBroken(check(t, { 'src/main.rs': null }), /src\/main\.rs/);
});

test('fails on a broken anchor in the same and in another file', (t) => {
  assertBroken(check(t, { 'docs/new.md': '# New\n\n[x](#old)\n' }), /new\.md#old/);
  assertBroken(check(t, { 'docs/new.md': '[x](../README.md#old)\n' }), /README\.md#old/);
});

test('fails on a Vietnamese anchor without its diacritics', (t) => {
  assertBroken(
    check(t, { 'docs/new.md': '[x](adr.md#4-danh-sach-dong-bang)\n' }),
    /adr\.md#4-danh-sach-dong-bang/,
  );
});

test('fails on broken reference links, images and HTML links', (t) => {
  const text = '[x][r] ![i](a.png) <a href="b.md">b</a>\n\n[r]: c.md\n';
  const result = check(t, { 'docs/new.md': text });
  for (const name of [/a\.png/, /b\.md/, /c\.md/]) assertBroken(result, name);
});

test('checks files with spaces, diacritics or glob characters in their names', (t) => {
  for (const name of ['a b.md', 'tài liệu.md', '[slug].md', 'a*b.md', '#note.md'])
    assertBroken(check(t, { [name]: '[x](missing.md)\n' }), /missing\.md/);
});

test('checks a new file that is not staged yet, and skips ignored files', (t) => {
  const write = (path) => (root) => writeFileSync(join(root, path), '[x](missing.md)\n');
  assertBroken(check(t, {}, { prepare: write('new.md') }), /missing\.md/);
  const ignored = check(t, { '.gitignore': 'local.md\n' }, { prepare: write('local.md') });
  assert.equal(ignored.status, 0, ignored.output);
});

test('a tracked file deleted from the working tree is not an error of its own', (t) => {
  const { status, output } = check(
    t,
    { 'docs/old.md': '# Old\n' },
    { prepare: (root) => rmSync(join(root, 'docs/old.md')) },
  );
  assert.equal(status, 0, output);
});

test('does not check external URLs', (t) => {
  const text = '[x](https://does-not-exist.invalid/x) [m](mailto:a@does-not-exist.invalid)\n';
  const { status, output } = check(t, { 'docs/new.md': text });
  assert.equal(status, 0, output);
});

test('a lychee.toml or .lycheeignore in the repository cannot switch the check off', (t) => {
  const broken = { 'docs/new.md': '[x](missing.md)\n' };
  assertBroken(check(t, { ...broken, 'lychee.toml': 'exclude = [".*"]\n' }), /missing\.md/);
  assertBroken(check(t, { ...broken, '.lycheeignore': '.*\n' }), /missing\.md/);
});

test('fails when there is no Markdown file to check', (t) => {
  const { status, output } = check(t, { 'README.md': null, 'docs/adr.md': null });
  assert.notEqual(status, 0);
  assert.match(output, /no Markdown files/);
});

test('never runs a changed cache or a download whose SHA-256 differs from the pin', (t) => {
  // A fake curl that writes something else, and a cache with a tampered archive for every build.
  const bin = mkdtempSync(join(tmpdir(), 'provex-links-bin-'));
  t.after(() => rmSync(bin, { recursive: true, force: true }));
  const fake = '#!/bin/sh\nwhile [ "$1" != -o ]; do shift; done\necho tampered > "$2"\n';
  writeFileSync(join(bin, 'curl'), fake, { mode: 0o755 });
  const version = /^VERSION=(.+)$/m.exec(readFileSync(script, 'utf8'))[1];
  const cache = join(bin, 'cache', version);
  mkdirSync(cache, { recursive: true });
  for (const [, target] of readFileSync(script, 'utf8').matchAll(/target=(\S+);/g))
    writeFileSync(join(cache, `lychee-${target}.tar.gz`), 'tampered');
  const env = { PATH: `${bin}:${process.env.PATH}`, PROVEX_LYCHEE_DIR: join(bin, 'cache') };
  const { status, output } = check(t, {}, { env });
  assert.equal(status, 1, output);
  assert.match(output, /SHA-256 mismatch/);
});
