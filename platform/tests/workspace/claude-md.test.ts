// D-08 W01 AC4 (ADR-M84 §2.4, R133 in design/RULES.md): the platform's rules live in
// platform/CLAUDE.md or in the CLAUDE.md of a folder below it. The root CLAUDE.md holds the rules
// of the whole repository, without IDs. Every rule bullet ends with its IDs (`[R043]`), and
// design/RULES.md names the file of each ID. A rule that is lost, copied or moved without the
// register fails here; platform/CLAUDE.md stays under its word budget (QUESTIONS #425).
import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { repoRoot } from './helpers';

const root = repoRoot();
const read = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');

const MAIN = 'platform/CLAUDE.md';

/** The budget of that file: about 40 % less than before the split (4,790 words). */
const WORD_BUDGET = 3000;

function claudeFiles(dir = 'platform'): string[] {
  return fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((entry) => {
    const rel = path.join(dir, entry.name).split(path.sep).join('/');
    if (entry.isDirectory()) {
      const skip = ['node_modules', 'dist'].includes(entry.name);
      return skip ? [] : claudeFiles(rel);
    }
    return entry.name === 'CLAUDE.md' ? [rel] : [];
  });
}

/** ID → file, from the "File" column of design/RULES.md (one file per base ID). */
function registerFiles(): Map<string, string> {
  const map = new Map<string, string>();
  for (const line of read('design/RULES.md').split('\n')) {
    const m = /^\| (R\d{3})[a-z,–-]*\b.*\| ([^|]*CLAUDE\.md) \|$/.exec(line);
    if (!m) continue;
    const [, id, file] = m;
    const known = map.get(id!);
    if (known !== undefined && known !== file!.trim()) {
      throw new Error(`${id} is in two files in design/RULES.md`);
    }
    map.set(id!, file!.trim());
  }
  return map;
}

/** ID → the files whose bullets carry the tag. */
function tags(files: string[]): Map<string, string[]> {
  const found = new Map<string, string[]>();
  for (const file of files) {
    for (const m of read(file).matchAll(/\[((?:R\d{3} ?)+)\]\s*$/gm)) {
      for (const id of m[1]!.trim().split(' ')) found.set(id, [...(found.get(id) ?? []), file]);
    }
  }
  return found;
}

describe('W01: the rules of every CLAUDE.md (R133)', () => {
  const files = claudeFiles();
  const register = registerFiles();
  const found = tags(files);

  it('finds the register and the CLAUDE.md files', () => {
    expect(register.size).toBeGreaterThan(80);
    expect(files).toContain(MAIN);
  });

  it('tags every rule of the register once, in the file the register names', () => {
    const wrong = [...register].filter(([id, file]) => {
      const where = found.get(id) ?? [];
      return where.length !== 1 || where[0] !== file;
    });
    expect(
      wrong.map(
        ([id, file]) => `${id}: register ${file}, found ${JSON.stringify(found.get(id) ?? [])}`,
      ),
    ).toEqual([]);
  });

  it('has no tag that the register does not know', () => {
    expect([...found.keys()].filter((id) => !register.has(id))).toEqual([]);
  });

  it('lists every folder CLAUDE.md in the index, and every listed file exists', () => {
    const text = read(MAIN);
    const index = text.slice(text.indexOf('## Rules in other folders'));
    const listed = [...index.matchAll(/^- `([^`]+\/CLAUDE\.md)`/gm)].map((m) => m[1]!);
    expect(listed.sort()).toEqual(files.filter((f) => f !== MAIN).sort());
  });

  it(`keeps platform/CLAUDE.md under ${WORD_BUDGET} words`, () => {
    const words = read(MAIN).split(/\s+/).filter(Boolean).length;
    expect(words).toBeLessThanOrEqual(WORD_BUDGET);
  });
});
