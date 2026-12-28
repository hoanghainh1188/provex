// Every Mermaid source has its SVG and the other way round, and the SVG carries the SHA-256 of the
// source it was rendered from: a changed source without a new SVG fails here. Rendering is not
// part of this repository (handbook/diagrams/README.md).
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { repoRoot } from './helpers';

const dir = path.join(repoRoot(), 'handbook/diagrams');
const names = (folder: string, ext: string) =>
  fs
    .readdirSync(path.join(dir, folder))
    .filter((file) => file.endsWith(ext))
    .map((file) => file.slice(0, -ext.length))
    .sort();
const sources = names('src', '.mmd');

describe('handbook/diagrams', () => {
  it('has one SVG for every source', () => {
    expect(sources.length).toBeGreaterThan(5);
    expect(names('svg', '.svg')).toEqual(sources);
  });

  it.each(sources)('%s.svg was rendered from the current source', (name) => {
    const source = fs.readFileSync(path.join(dir, 'src', `${name}.mmd`));
    const svg = fs.readFileSync(path.join(dir, 'svg', `${name}.svg`), 'utf8');
    const hash = createHash('sha256').update(source).digest('hex');
    expect(svg.split('\n')[0]).toBe(`<!-- source-sha256: ${hash} -->`);
  });
});
