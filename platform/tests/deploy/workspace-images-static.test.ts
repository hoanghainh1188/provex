// Images that install the pnpm workspace inside the build need `contracts`:
// `platform/packages/core` depends on `@provex/contracts`, which lives outside `platform/`
// (ADR-C06). Without it `pnpm install` stops with ERR_PNPM_WORKSPACE_PKG_NOT_FOUND.
import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { root } from './compose';

const dockerfiles = fs
  .globSync('{platform,engine}/**/Dockerfile', {
    cwd: root,
    exclude: (name) => /(^|\/)(node_modules|target|dist)$/.test(name),
  })
  .sort();

/** The Dockerfile without comments, so that a commented-out COPY does not count. */
const instructions = (file: string) =>
  fs.readFileSync(path.join(root, file), 'utf8').replace(/^\s*#.*$/gm, '');

const workspaceImages = dockerfiles.filter((file) => {
  const text = instructions(file);
  return /^COPY platform\/packages /m.test(text) && /\bpnpm install\b/.test(text);
});

describe('images built from the pnpm workspace', () => {
  it('finds the known ones', () => {
    expect(workspaceImages).toEqual(
      expect.arrayContaining(
        ['api', 'interceptor', 'runner', 'tool-code-index', 'tool-project-docs', 'worker'].map(
          (app) => `platform/apps/${app}/Dockerfile`,
        ),
      ),
    );
  });

  it.each(workspaceImages)('%s copies contracts before pnpm install', (file) => {
    const beforeInstall = instructions(file).split(/\bpnpm install\b/)[0];
    expect(beforeInstall).toMatch(/^COPY contracts contracts$/m);
  });
});
