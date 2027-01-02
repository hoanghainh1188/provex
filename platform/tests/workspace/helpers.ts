import fs from 'node:fs';
import path from 'node:path';

/** Walks up from the current directory to the folder that holds pnpm-workspace.yaml. */
export function repoRoot(): string {
  let dir = process.cwd();
  while (!fs.existsSync(path.join(dir, 'pnpm-workspace.yaml'))) {
    const parent = path.dirname(dir);
    if (parent === dir) throw new Error('pnpm-workspace.yaml not found above ' + process.cwd());
    dir = parent;
  }
  return dir;
}

export interface WorkspacePackage {
  dir: string;
  name: string;
}

/** The packages required by design/D-03 section 11 (D-08 A01 AC2), plus `messages` (ADR-M18), `secrets` (A04,
 * ADR-M21), `workflow-client` (B07, ADR-M30), `telemetry` (A08, ADR-M35), and `api-schemas` and the
 * `dashboard` app (U01, ADR-M54). */
export const EXPECTED_PACKAGES: readonly WorkspacePackage[] = [
  { dir: 'platform/apps/api', name: '@provex/api' },
  { dir: 'platform/apps/worker', name: '@provex/worker' },
  { dir: 'platform/apps/runner', name: '@provex/runner' },
  { dir: 'platform/apps/interceptor', name: '@provex/interceptor' },
  { dir: 'platform/apps/tool-project-docs', name: '@provex/tool-project-docs' },
  { dir: 'platform/apps/tool-code-index', name: '@provex/tool-code-index' },
  { dir: 'platform/apps/cli', name: '@provex/cli' },
  { dir: 'platform/apps/dashboard', name: '@provex/dashboard' },
  { dir: 'platform/eval', name: '@provex/eval' },
  { dir: 'platform/packages/core', name: '@provex/core' },
  { dir: 'platform/packages/contracts', name: '@provex/platform-contracts' },
  { dir: 'platform/packages/config', name: '@provex/config' },
  { dir: 'platform/packages/messages', name: '@provex/messages' },
  { dir: 'platform/packages/api-schemas', name: '@provex/api-schemas' },
  { dir: 'platform/packages/secrets', name: '@provex/secrets' },
  { dir: 'platform/packages/workflow-client', name: '@provex/workflow-client' },
  { dir: 'platform/packages/telemetry', name: '@provex/telemetry' },
  { dir: 'platform/packages/agent-kit', name: '@provex/agent-kit' },
  { dir: 'platform/packages/adapters/git-github', name: '@provex/adapter-git-github' },
  { dir: 'platform/packages/adapters/agent-openhands', name: '@provex/adapter-agent-openhands' },
  { dir: 'platform/packages/adapters/agent-opencode', name: '@provex/adapter-agent-opencode' },
  { dir: 'platform/packages/adapters/model-litellm', name: '@provex/adapter-model-litellm' },
  { dir: 'platform/packages/adapters/evidence-s3', name: '@provex/adapter-evidence-s3' },
  {
    dir: 'platform/packages/adapters/knowledge-pgvector',
    name: '@provex/adapter-knowledge-pgvector',
  },
  { dir: 'platform/packages/adapters/docreader', name: '@provex/adapter-docreader' },
  {
    dir: 'platform/packages/adapters/code-treesitter',
    name: '@provex/adapter-code-treesitter',
  },
  { dir: 'platform/packages/adapters/traces-langfuse', name: '@provex/adapter-traces-langfuse' },
  { dir: 'platform/packages/adapters/policy-simple', name: '@provex/adapter-policy-simple' },
  { dir: 'platform/deploy/docker-authz', name: '@provex/docker-authz' },
];

export interface PackageManifest {
  name: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
}

export function readJson<T>(file: string): T {
  return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
}
