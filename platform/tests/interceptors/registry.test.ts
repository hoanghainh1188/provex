// #122 (ADR-C08 D4, D7): the key, version and hash of each interceptor, and which chains are accepted.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  BUILT_IN_INTERCEPTORS,
  builtInChain,
  resolveChain,
  type Interceptor,
} from '../../packages/core/src/interceptors/index.js';

const dir = path.resolve(__dirname, '../../packages/core/src/interceptors');
const lock = JSON.parse(
  fs.readFileSync(path.join(dir, 'interceptors.lock.json'), 'utf8'),
) as Record<string, Record<string, string>>;

const filesOf = (key: string) =>
  fs
    .readdirSync(path.join(dir, key), { recursive: true, encoding: 'utf8' })
    .filter((f) => fs.statSync(path.join(dir, key, f)).isFile())
    .map((f) => f.split(path.sep).join('/'))
    .sort();
const textOf = (key: string, file: string) =>
  fs.readFileSync(path.join(dir, key, file), 'utf8').replace(/\r\n/g, '\n');

/** SHA-256 over `<path> NUL <text> NUL` of each source file, sorted by path. */
function sourceHash(key: string): string {
  const hash = createHash('sha256');
  for (const file of filesOf(key)) hash.update(`${file}\0${textOf(key, file)}\0`, 'utf8');
  return hash.digest('hex');
}

const keys = BUILT_IN_INTERCEPTORS.map((i) => i.entry.interceptor_key);

describe('key, version and hash (D4)', () => {
  it.each(BUILT_IN_INTERCEPTORS.map((i) => [i.entry.interceptor_key, i] as const))(
    '%s: the pinned hash is the hash of its source',
    (key, { entry }) => {
      expect(entry.sha256, `${key} changed: pin this hash and raise its version`).toBe(
        sourceHash(key),
      );
    },
  );

  it('a published version keeps its hash, and the current one is in the lock file', () => {
    for (const { entry } of BUILT_IN_INTERCEPTORS) {
      expect(
        lock[entry.interceptor_key]?.[entry.interceptor_version],
        `a changed interceptor needs a new version in interceptors.lock.json`,
      ).toBe(entry.sha256);
    }
    expect(Object.keys(lock).sort()).toEqual([...keys].sort());
  });

  it.each(keys)(
    '%s runs only code that its hash covers: it imports types and its own files',
    (key) => {
      for (const file of filesOf(key)) {
        const imports = [
          ...textOf(key, file).matchAll(/^(?:import|export)\b[^;]*?from\s+'([^']+)'/gm),
        ];
        for (const [statement, from] of imports) {
          const own = from!.startsWith('./') && !from!.includes('..');
          expect(own || statement.startsWith('import type '), `${file}: ${from!}`).toBe(true);
        }
        expect(textOf(key, file)).not.toMatch(/\bimport\s*\(|\brequire\s*\(/);
      }
    },
  );
});

describe('the built-in chain (D7)', () => {
  it('has the residency guard first, before the call and fail_closed', () => {
    expect(builtInChain()).toEqual(BUILT_IN_INTERCEPTORS.map((i) => i.entry));
    expect(builtInChain()[0]).toMatchObject({
      interceptor_key: 'residency-guard',
      hook: 'pre_llm',
      order: 0,
      on_failure: 'fail_closed',
    });
  });
});

describe('the chain of a contract', () => {
  const extra: Interceptor = {
    entry: {
      interceptor_key: 'extra',
      interceptor_version: '2.0.0',
      sha256: 'e'.repeat(64),
      hook: 'post_llm',
      order: 5,
      on_failure: 'fail_closed',
      timeout_ms: 100,
    },
    run: () => ({ decision: 'allow' }),
  };
  const known = [...BUILT_IN_INTERCEPTORS, extra];
  const builtIn = builtInChain();

  it('resolves to the interceptors it names', () => {
    expect(resolveChain(known, builtIn)).toEqual(BUILT_IN_INTERCEPTORS);
    expect(resolveChain(known, [...builtIn, extra.entry])).toEqual(known);
  });

  it('is refused when one value is not that of the registry', () => {
    for (const change of [
      { interceptor_key: 'other' },
      { interceptor_version: '2.0.1' },
      { sha256: 'f'.repeat(64) },
      { hook: 'during_llm' as const },
      { order: 6 },
      { on_failure: 'fail_open' as const },
      { timeout_ms: 101 },
    ]) {
      expect(resolveChain(known, [...builtIn, { ...extra.entry, ...change }])).toBeUndefined();
    }
  });

  it('is refused without every built-in, also when it is empty', () => {
    expect(resolveChain(known, [])).toBeUndefined();
    expect(resolveChain(known, [extra.entry])).toBeUndefined();
  });
});
