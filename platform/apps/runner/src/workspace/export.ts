// Reads the run's workspace out of its sandbox, and stores the proposal of an L1 run (task C06
// session 2b, D-09 T09, design/ADR-M33 §2.9, QUESTIONS #111).
//
// `exportWorkspace` reads the folder with the change (`/workspace`, or what the adapter's sandbox
// profile names) with Docker's archive endpoint only from the run's own sandbox: the container must have the run's sandbox name and this runner's instance and run
// labels. The archive is untrusted (`untar.ts`) and streamed: paths the ignore rules of
// `base_sha` ignore (`ignore.ts`, `node_modules`) are read past, never kept.
//
// `computeRunPatch` mirrors it onto the runner's clone and computes the patch with hardened git
// (`proposal.ts`). `storeProposal` stores it through the evidence store at `<intent>/<run>.patch` (the store adds
// its key prefix and the tenant; never overwritten), records the evidence item and the run event
// `proposal_stored` (hash and counts only).
import path from 'node:path';

import type { EvidenceStore, RunContractView } from '@provex/platform-contracts';
import { parseTenantId, type PlatformDatabase } from '@provex/core';

import type { DockerClient } from '../docker/client.js';
import { WORKSPACE_PATH } from '../docker/guard.js';
import { RunnerError } from '../errors.js';
import { runNames, runOfLabels } from '../names.js';
import type { RunnerSettings } from '../settings.js';
import { IgnoreChecker } from './ignore.js';
import {
  computeProposal,
  mirrorWorkspace,
  neutraliseAttributes,
  type Proposal,
} from './proposal.js';
import { untarWorkspace, type EntryFilter, type WorkspaceEntry } from './untar.js';

/** Upper bound of the entries kept from a workspace archive. */
export const MAX_WORKSPACE_ENTRIES = 100_000;

/** The name of the run's sandbox. Throws for a container that is not this runner's or this run's. */
export async function ownSandbox(
  docker: DockerClient,
  settings: Pick<RunnerSettings, 'instance'>,
  runId: string,
): Promise<string> {
  const { container } = runNames(runId);
  const info = await docker.containerInspect(container);
  if (
    !info ||
    info.Name !== `/${container}` ||
    runOfLabels(info.Config?.Labels, settings.instance)?.runId !== runId
  ) {
    throw new RunnerError('runner.workspace.not_own_sandbox');
  }
  return container;
}

/**
 * Reads the run's workspace out of its own sandbox, as a stream, keeping only what `filter`
 * keeps (for a proposal: `IgnoreChecker.filter`, the ignore rules of `base_sha`).
 */
export async function exportWorkspace(
  docker: DockerClient,
  settings: Pick<RunnerSettings, 'instance' | 'workspaceMaxBytes' | 'exportMaxBytes'>,
  runId: string,
  filter?: EntryFilter,
  changePath: string = WORKSPACE_PATH,
): Promise<WorkspaceEntry[]> {
  const container = await ownSandbox(docker, settings, runId);
  const archive = await docker.getArchive(container, changePath);
  try {
    return await untarWorkspace(
      archive,
      path.posix.basename(changePath),
      {
        maxBytes: settings.workspaceMaxBytes,
        maxEntries: MAX_WORKSPACE_ENTRIES,
        maxStreamBytes: settings.exportMaxBytes,
      },
      filter,
    );
  } catch (error) {
    if (error instanceof RunnerError) throw error;
    throw new RunnerError('runner.workspace.archive_invalid'); // the stream broke off
  } finally {
    archive.destroy();
  }
}

/** Exports the workspace and lays it over the runner's clone; the file contents go out of scope. */
async function exportAndMirror(
  deps: Pick<ProposalDeps, 'docker' | 'settings' | 'changePath'>,
  runId: string,
  repoDir: string,
  home: string,
): Promise<{ readonly asked: number }> {
  neutraliseAttributes(repoDir);
  const ignore = await IgnoreChecker.start(repoDir, home, deps.settings.git.timeoutMs);
  try {
    const entries = await exportWorkspace(
      deps.docker,
      deps.settings,
      runId,
      ignore.filter,
      deps.changePath,
    );
    mirrorWorkspace(repoDir, entries);
    return { asked: ignore.asked };
  } finally {
    ignore.close();
  }
}

export interface ProposalDeps {
  readonly db: PlatformDatabase;
  readonly docker: DockerClient;
  readonly settings: RunnerSettings;
  readonly evidence: EvidenceStore;
  /** #120: the folder of the sandbox with the change. Default: `/workspace`. */
  readonly changePath?: string;
}

export interface StoredProposal {
  readonly uri: string;
  readonly sha256: string;
  readonly sizeBytes: number;
  readonly changedFiles: number;
}

/**
 * Mirrors the sandbox's workspace onto the runner's clone and computes the patch against
 * `base_sha` with hardened git. Nothing the sandbox reports is used. Shared by the L1 proposal
 * (C06 2b) and the diff of every run (C07, ADR-M34 §2.2).
 */
export async function computeRunPatch(
  deps: Pick<ProposalDeps, 'docker' | 'settings' | 'changePath'>,
  contract: Pick<RunContractView, 'run_id' | 'base_sha'>,
  cloneDir: string,
): Promise<Proposal> {
  const repoDir = path.join(cloneDir, 'repo');
  const home = path.join(cloneDir, 'home');
  await exportAndMirror(deps, contract.run_id, repoDir, home);
  return computeProposal(repoDir, home, contract.base_sha, {
    timeoutMs: deps.settings.git.timeoutMs,
    maxPatchBytes: deps.settings.workspaceMaxBytes,
  });
}

/**
 * `cloneDir` is the folder of the runner's clone (with `repo` and `home`), kept for the run by
 * `provisionRun`. Throws a `RunnerError` or `EvidenceError`; the caller fails the run.
 */
export async function storeProposal(
  deps: ProposalDeps,
  contract: RunContractView,
  cloneDir: string,
): Promise<StoredProposal> {
  const proposal = await computeRunPatch(deps, contract, cloneDir);
  const stored = await deps.evidence.put(
    contract.tenant_id,
    `${contract.intent_id}/${contract.run_id}.patch`,
    proposal.patch,
    'text/x-diff',
  );
  const scope = deps.db.forTenant(parseTenantId(contract.tenant_id));
  await scope.transaction(async (tx) => {
    await tx.evidenceItems.record({
      intentId: contract.intent_id,
      runId: contract.run_id,
      kind: 'proposal',
      storageUri: stored.uri,
      sha256: stored.sha256,
      sizeBytes: stored.sizeBytes,
    });
    await tx.runEvents.append(contract.run_id, 'proposal_stored', {
      sha256: stored.sha256,
      size_bytes: stored.sizeBytes,
      changed_files: proposal.changedFiles.length,
    });
  });
  return { ...stored, changedFiles: proposal.changedFiles.length };
}
