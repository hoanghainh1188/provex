// D-08 A01 AC3 and ADR-M16: lint fails when a package crosses a module boundary.
//   - @provex/core must not import any @provex/adapter-* or @provex/agent-kit.
//   - @provex/adapter-* may import @provex/platform-contracts only; @provex/adapter-agent-* also @provex/agent-kit
//     (X03, ADR-M88 §2.3), which itself imports @provex/platform-contracts only.
import path from 'node:path';
import { ESLint } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';

import { EXPECTED_PACKAGES, type PackageManifest, readJson, repoRoot } from './helpers';

const root = repoRoot();
const RULE_ID = 'sdlc-local/module-boundaries';
// The real repo config, minus type information: the probe files below do not exist on disk, so the
// TypeScript project service cannot load them. The boundary rule does not use type information.
const eslint = new ESLint({
  cwd: root,
  overrideConfig: {
    files: ['**/*.ts'],
    languageOptions: { parserOptions: { projectService: false, project: null } },
    rules: Object.fromEntries(
      Object.keys(tseslint.configs.disableTypeChecked.rules ?? {}).map((rule) => [rule, 'off']),
    ),
  },
});

/** Lints `code` with the repo config, as if it were a new file at `relativePath`. */
async function boundaryErrors(relativePath: string, code: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: path.join(root, relativePath) });
  const messages = result?.messages ?? [];
  const fatal = messages.filter((m) => m.fatal);
  if (fatal.length > 0) throw new Error(fatal.map((m) => m.message).join('\n'));
  return messages.filter((m) => m.ruleId === RULE_ID).map((m) => m.message);
}

const CORE_FILE = 'platform/packages/core/src/boundary-probe.ts';
const DEEP_CORE_FILE = 'platform/packages/core/src/audit/deep/boundary-probe.ts';
const ADAPTER_FILE = 'platform/packages/adapters/git-github/src/boundary-probe.ts';
const APP_FILE = 'platform/apps/api/src/boundary-probe.ts';
const AGENT_ADAPTER_FILE = 'platform/packages/adapters/agent-openhands/src/boundary-probe.ts';
const AGENT_KIT_FILE = 'platform/packages/agent-kit/src/boundary-probe.ts';

describe('core must not import adapters (AC3)', () => {
  it.each([
    ['package import', `import '@provex/adapter-git-github';`],
    ['named import', `import { x } from '@provex/adapter-model-litellm';\nexport { x };`],
    ['sub-path import', `import '@provex/adapter-evidence-s3/dist/index.js';`],
    ['re-export', `export * from '@provex/adapter-policy-simple';`],
    ['dynamic import', `export const load = () => import('@provex/adapter-agent-openhands');`],
    [
      'type-only import',
      `import type { X } from '@provex/adapter-git-github';\nexport type Y = X;`,
    ],
    ['inline type import', `export type T = import('@provex/adapter-git-github').X;`],
    ['relative import', `import '../../adapters/git-github/src/index.js';`],
  ])('fails for a %s', async (_kind, code) => {
    const errors = await boundaryErrors(CORE_FILE, code);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('@provex/core must not import @provex/adapter-');
  });

  it('fails for a relative import from a nested folder', async () => {
    const errors = await boundaryErrors(
      DEEP_CORE_FILE,
      `import '../../../../adapters/model-litellm/src/index.js';`,
    );
    expect(errors).toEqual([
      expect.stringContaining('@provex/core must not import @provex/adapter-model-litellm'),
    ]);
  });

  it('fails for a relative import with different letter case (case-insensitive file systems)', async () => {
    const errors = await boundaryErrors(
      CORE_FILE,
      `import '../../Adapters/Git-Github/src/index.js';`,
    );
    expect(errors).toEqual([
      expect.stringContaining('@provex/core must not import @provex/adapter-git-github'),
    ]);
  });

  it.each([
    [
      'template literal with an expression',
      'const n = "git-github";\nexport const l = () => import(`@provex/adapter-${n}`);',
    ],
    ['string concatenation', `export const l = () => import('@provex/adapter-' + 'git-github');`],
    ['variable', `const m = '@provex/adapter-git-github';\nexport const l = () => import(m);`],
  ])('fails for a computed dynamic import (%s), which cannot be checked', async (_kind, code) => {
    const errors = await boundaryErrors(CORE_FILE, code);
    expect(errors).toEqual([
      expect.stringContaining('must use a static string for dynamic imports'),
    ]);
  });

  it('allows core to import contracts, config and its own files', async () => {
    const code = [
      `import '@provex/platform-contracts';`,
      `import '@provex/config';`,
      `import './other.js';`,
      `import 'node:fs';`,
    ].join('\n');
    expect(await boundaryErrors(CORE_FILE, code)).toEqual([]);
  });

  it('control: the same adapter import is allowed in an app', async () => {
    expect(await boundaryErrors(APP_FILE, `import '@provex/adapter-git-github';`)).toEqual([]);
  });

  it('control: computed dynamic imports are allowed in an app (no boundary rule applies)', async () => {
    const code = `const m = 'x';\nexport const l = () => import(m);`;
    expect(await boundaryErrors(APP_FILE, code)).toEqual([]);
  });
});

describe('adapters may import @provex/platform-contracts only', () => {
  it.each([
    ['core', `import '@provex/core';`, '@provex/core'],
    ['config', `import '@provex/config';`, '@provex/config'],
    ['another adapter', `import '@provex/adapter-model-litellm';`, '@provex/adapter-model-litellm'],
    ['an app', `import '@provex/api';`, '@provex/api'],
    ['core by relative path', `import '../../../core/src/index.js';`, '@provex/core'],
    [
      'another adapter by relative path',
      `import '../../evidence-s3/src/index.js';`,
      '@provex/adapter-evidence-s3',
    ],
    ['core by dynamic import', `export const l = () => import('@provex/core');`, '@provex/core'],
    ['core by require', `import m = require('@provex/core');\nexport { m };`, '@provex/core'],
  ])('fails when importing %s', async (_kind, code, target) => {
    const errors = await boundaryErrors(ADAPTER_FILE, code);
    expect(errors).toEqual([
      expect.stringContaining(
        `@provex/adapter-git-github may only import @provex/platform-contracts; ${target}`,
      ),
    ]);
  });

  it('allows contracts, its own files and third-party packages', async () => {
    const code = [
      `import '@provex/platform-contracts';`,
      `import './client.js';`,
      `import 'node:crypto';`,
    ].join('\n');
    expect(await boundaryErrors(ADAPTER_FILE, code)).toEqual([]);
  });
});

describe('X03: the agent adapters share @provex/agent-kit (ADR-M88 §2.3)', () => {
  it('an agent adapter may import contracts and agent-kit', async () => {
    const code = [`import '@provex/platform-contracts';`, `import '@provex/agent-kit';`].join('\n');
    expect(await boundaryErrors(AGENT_ADAPTER_FILE, code)).toEqual([]);
  });

  it.each([
    ['another agent adapter', `import '@provex/adapter-agent-opencode';`],
    ['another adapter', `import '@provex/adapter-model-litellm';`],
    ['core', `import '@provex/core';`],
  ])('an agent adapter may not import %s', async (_kind, code) => {
    const errors = await boundaryErrors(AGENT_ADAPTER_FILE, code);
    expect(errors).toEqual([
      expect.stringContaining(
        '@provex/adapter-agent-openhands may only import @provex/platform-contracts, @provex/agent-kit',
      ),
    ]);
  });

  it('any other adapter may not import agent-kit', async () => {
    expect(await boundaryErrors(ADAPTER_FILE, `import '@provex/agent-kit';`)).toEqual([
      expect.stringContaining(
        '@provex/adapter-git-github may only import @provex/platform-contracts;',
      ),
    ]);
  });

  it('agent-kit imports contracts only, and core never imports agent-kit', async () => {
    expect(await boundaryErrors(AGENT_KIT_FILE, `import '@provex/platform-contracts';`)).toEqual(
      [],
    );
    expect(
      await boundaryErrors(AGENT_KIT_FILE, `import '@provex/adapter-agent-openhands';`),
    ).toEqual([
      expect.stringContaining('@provex/agent-kit may only import @provex/platform-contracts;'),
    ]);
    expect(await boundaryErrors(CORE_FILE, `import '@provex/agent-kit';`)).toEqual([
      expect.stringContaining('@provex/core must not import @provex/agent-kit'),
    ]);
  });
});

describe('package manifests respect the same boundaries', () => {
  function workspaceDeps(dir: string): string[] {
    const manifest = readJson<PackageManifest>(path.join(root, dir, 'package.json'));
    return Object.keys({
      ...manifest.dependencies,
      ...manifest.devDependencies,
      ...manifest.peerDependencies,
    }).filter((dep) => dep.startsWith('@provex/'));
  }

  it('core does not depend on any adapter', () => {
    expect(
      workspaceDeps('platform/packages/core').filter((d) => d.startsWith('@provex/adapter-')),
    ).toEqual([]);
  });

  it.each(EXPECTED_PACKAGES.filter((p) => p.name.startsWith('@provex/adapter-')))(
    '$name depends on no workspace package except @provex/platform-contracts (and agent-kit for an agent)',
    ({ dir, name }) => {
      const allowed = name.startsWith('@provex/adapter-agent-')
        ? ['@provex/platform-contracts', '@provex/agent-kit']
        : ['@provex/platform-contracts'];
      expect(workspaceDeps(dir).filter((d) => !allowed.includes(d))).toEqual([]);
    },
  );

  it('agent-kit depends on @provex/platform-contracts only, and core not on agent-kit', () => {
    expect(workspaceDeps('platform/packages/agent-kit')).toEqual(['@provex/platform-contracts']);
    expect(workspaceDeps('platform/packages/core')).not.toContain('@provex/agent-kit');
  });
});
