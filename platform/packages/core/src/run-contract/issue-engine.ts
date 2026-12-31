// Issuing a Run Contract v6 for the ProvEx Engine (worker side, ADR-C06 D1): the same checks,
// signature and storage as the older schemas (`issue.ts`), another contract.
//
// `prepareRun` does not call this yet: no agent of the register has the adapter `provex-engine`
// before #114, which also brings the pinned image whose digest is part of the fingerprint.
import { randomUUID } from 'node:crypto';

import type { TenantScope } from '../db/tenant-scope.js';
import type { Registry } from '../registry/registry.js';
import type { EngineRunContract } from './canonical.js';
import { buildEngineRunContract } from './engine-contract.js';
import {
  loadIssueFacts,
  signAndStore,
  type IssueDeps,
  type IssuedRunContract,
  type IssueRunContract,
  type RunContractAgent,
} from './issue.js';

export interface EngineRunContractAgent extends Omit<RunContractAgent, 'adapter'> {
  /** `sha256:…` of the engine image that will run: a part of the fingerprint. */
  readonly runtimeImageDigest: string;
  /** The agent's pinned gateway model; one of `allowedModels` (I9). */
  readonly modelRef: string;
}

export interface IssueEngineRunContract extends Omit<IssueRunContract, 'agent'> {
  readonly agent: EngineRunContractAgent;
}

export interface IssueEngineDeps extends IssueDeps {
  /** Resolves the oversight modes from the configuration in force. */
  readonly registry: Pick<Registry, 'policyFor'>;
}

export interface IssuedEngineRunContract extends Omit<IssuedRunContract, 'envelope'> {
  readonly envelope: { readonly contract: EngineRunContract; readonly signature: string };
}

export async function issueEngineRunContract(
  scope: TenantScope,
  input: IssueEngineRunContract,
  deps: IssueEngineDeps,
): Promise<IssuedEngineRunContract> {
  const { intent, plan, project } = await loadIssueFacts(scope, input);
  // The hash in the contract and the modes come from this one reading of the configuration.
  const { config, configHash, policy } = await deps.registry.policyFor(scope, intent.project_id);
  const contract = buildEngineRunContract({
    ...input,
    config,
    configHash,
    policy,
    runId: randomUUID(),
    correlationId: randomUUID(),
    tenantId: scope.tenantId,
    projectId: intent.project_id,
    repo: project.repo_full_name,
    repoPath: project.repo_path,
    intent: {
      id: intent.id,
      code: intent.code,
      riskTier: intent.risk_tier,
      dataClass: intent.data_class,
    },
    plan: {
      id: plan.id,
      sha256: plan.plan_sha256,
      plannedFiles: plan.planned_files,
      changeFlags: plan.change_flags,
    },
    issuedAt: deps.now ? deps.now() : new Date(),
  });
  return signAndStore(scope, contract, deps.signer, input.triggeredBy);
}
