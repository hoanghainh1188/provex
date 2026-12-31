// The TypeScript and the Rust parser must give the same verdict on the same bytes. It needs cargo,
// so it runs apart from `pnpm check`: `just check-parity`, or `just parity 30000 7` for more.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { randomDocument, randomSource } from './mutate.mjs';
import { fixtures, verdict } from './verdict.mjs';

const REPO = fileURLToPath(new URL('../..', import.meta.url));
const count = wholeNumber('PARITY_COUNT', 500);
const seed = wholeNumber('PARITY_SEED', 26);

function wholeNumber(name, fallback) {
  const text = process.env[name] ?? String(fallback);
  if (!/^[1-9][0-9]{0,8}$/.test(text)) throw new Error(`${name} must be a whole number from 1`);
  return Number(text);
}

/** The verdict of the Rust parser on each { kind, json }. */
function rustVerdicts(documents) {
  const args = ['run', '--quiet', '--locked', '-p', 'provex-contract', '--example', 'verdicts'];
  const { status, error, stdout, stderr } = spawnSync('cargo', args, {
    cwd: REPO,
    input: documents.map(({ kind, json }) => `${kind}\t${json}\n`).join(''),
    encoding: 'utf8',
    maxBuffer: 1024 ** 3,
  });
  if (error) throw error;
  assert.equal(status, 0, stderr);
  const verdicts = stdout.trimEnd().split('\n');
  assert.equal(verdicts.length, documents.length, 'one verdict per document');
  return verdicts;
}

/** Returns the common verdicts, or fails with the first documents the two sides disagree on. */
function compare(documents) {
  const rust = rustVerdicts(documents);
  const typescript = documents.map(({ kind, json }) => verdict(kind, json));
  const different = documents.flatMap(({ name, kind, json }, i) => (rust[i] === typescript[i]
    ? [] : [`${name} (${kind}): TypeScript ${typescript[i]}, Rust ${rust[i]}\n${json}`]));
  assert.equal(different.length, 0, `${different.length} differ:\n${different.slice(0, 5).join('\n')}`);
  return rust;
}

test('every fixture', () => {
  const all = fixtures();
  const verdicts = compare(all.map(({ dir, name, kind, document }) => ({ name: `${dir}/${name}`, kind, json: JSON.stringify(document) })));
  assert.deepEqual(verdicts, all.map(({ expect }) => expect));
});

test(`${count} random documents, seed ${seed}`, (t) => {
  const random = randomSource(seed);
  const bases = fixtures().filter(({ dir }) => dir === 'valid');
  const verdicts = compare(Array.from({ length: count }, (_, i) => {
    const { kind, document } = randomDocument(random, bases);
    return { name: `document ${i} of seed ${seed}`, kind, json: JSON.stringify(document) };
  }));
  const seen = Object.groupBy(verdicts, (v) => v);
  t.diagnostic(Object.entries(seen).map(([v, all]) => `${v}: ${all.length}`).sort().join(', '));
  if (count < 500) return;
  // Else the test would prove little. The schema and I2 refuse every contract that breaks I6.
  const reachable = ['pass', 'schema', 'I1', 'I2', 'I3', 'I4', 'I5', 'I7', 'I8', 'I9', 'I10', 'I11', 'I12', 'A1', 'A2', 'A3'];
  assert.deepEqual(reachable.filter((v) => !seen[v]), [], 'verdicts no document reached; try a larger PARITY_COUNT');
});
