// Building a Run Contract v6 for the ProvEx Engine (ADR-C06 D1). The type and the parser come from
// `contracts/`; what this function returns has passed the schema and I1 to I12.
import { createHash } from 'node:crypto';

import { canonicalJson } from '@provex/config';
import { parseContract, ParseError } from '@provex/contracts';
import { ENGINE_ADAPTER, type DataClass, type ProjectConfig } from '@provex/platform-contracts';

import { trustTierOf } from '../agents/trust-tier.js';
import { builtInChain } from '../interceptors/registry.js';
import { runContractBytes, type EngineRunContract } from './canonical.js';
import { RunContractError } from './errors.js';
import { resolveGovernance, type GovernanceFacts } from './governance.js';
import type { IssueEngineRunContract } from './issue-engine.js';
import { allowedTools, sortedGrants, sortedUnique } from './issue.js';

type FromIssue = Omit<IssueEngineRunContract, 'intentId' | 'planId' | 'triggeredBy'>;
type FromPolicy = Pick<GovernanceFacts, 'config' | 'configHash' | 'policy'>;

/** Everything a contract is built from. No database and no clock: the same facts, the same bytes. */
export interface EngineContractFacts extends FromIssue, FromPolicy {
  readonly runId: string;
  readonly correlationId: string;
  readonly tenantId: string;
  readonly projectId: string;
  /** `owner/name` on the Git host. */
  readonly repo: string;
  readonly repoPath: string;
  readonly intent: Pick<GovernanceFacts, 'riskTier' | 'dataClass'> & {
    readonly id: string;
    readonly code: string;
  };
  readonly plan: Pick<GovernanceFacts, 'changeFlags'> & {
    readonly id: string;
    readonly sha256: string;
    readonly plannedFiles: readonly string[];
  };
  readonly issuedAt: Date;
}

/** I12: at most 24 hours. The configuration allows more, so the error names the setting. */
const MAX_VALIDITY_MIN = 24 * 60;

const MEMORY_OFF: EngineRunContract['memory'] = {
  reason: 'disabled',
  version: null,
  set_sha256: null,
};

/** Residency rules (`allowed_prefixes`) do not exist in the project configuration yet. */
function modelPolicy(
  config: ProjectConfig,
  dataClass: DataClass,
): EngineRunContract['model_policy'] {
  const types = config.model_routing.allowed_provider_types[dataClass];
  return { kind: types.includes('api') ? 'any' : 'local_only', prefixes: [] };
}

/** Schema 6 has no `stdio` tools: none is planned (ADR-M69 §2.5). */
function httpGrants(grants: EngineContractFacts['toolGrants']): EngineRunContract['tool_grants'] {
  return sortedGrants(grants).map(({ transport, permissions, backing_services, ...grant }) => {
    if (transport !== 'http') {
      throw new RunContractError('invalid_input', 'only http tools reach a run', '/tool_grants');
    }
    return {
      ...grant,
      transport,
      permissions: [...permissions],
      backing_services: [...backing_services],
    };
  });
}

function agentOf(facts: EngineContractFacts): EngineRunContract['agent'] {
  const { agent } = facts;
  const components: EngineRunContract['agent']['fingerprint_components'] = {
    runtime_image_digest: agent.runtimeImageDigest,
    model_ref: agent.modelRef,
    instructions_sha256: agent.instructionsSha256,
    root_instructions_sha256: agent.rootInstructionsSha256,
    // The register has no skills yet.
    skills: [],
    tools: sortedGrants(facts.toolGrants).map(({ tool_key, tool_version, image_digest }) => ({
      tool_key,
      tool_version,
      image_digest,
    })),
  };
  return {
    agent_id: agent.id,
    agent_version: agent.version,
    adapter: ENGINE_ADAPTER,
    trust_tier: trustTierOf(ENGINE_ADAPTER),
    fingerprint: createHash('sha256').update(canonicalJson(components), 'utf8').digest('hex'),
    fingerprint_components: components,
  };
}

export function buildEngineRunContract(facts: EngineContractFacts): EngineRunContract {
  const { config, intent, plan, issuedAt } = facts;
  if (config.run.contract_validity_minutes > MAX_VALIDITY_MIN) {
    throw new RunContractError(
      'invalid_input',
      `a Run Contract v6 is valid for ${String(MAX_VALIDITY_MIN)} minutes at most`,
      'run.contract_validity_minutes',
    );
  }
  const expiresAt = new Date(issuedAt.getTime() + config.run.contract_validity_minutes * 60_000);
  return checked({
    schema_version: 6,
    run_id: facts.runId,
    intent_id: intent.id,
    tenant_id: facts.tenantId,
    project_id: facts.projectId,
    correlation_id: facts.correlationId,
    repo: facts.repo,
    base_sha: facts.baseSha,
    branch: `agent/${intent.code}`,
    repo_path: facts.repoPath,
    plan_id: plan.id,
    plan_sha256: plan.sha256,
    planned_files: [...plan.plannedFiles],
    agent: agentOf(facts),
    allowed_tools: allowedTools(facts.agent.tools, facts.planTools),
    tool_grants: httpGrants(facts.toolGrants),
    // The policy floor, also for a shadow run (ADR-C08 D7). Only what is enforced is listed.
    interceptors: builtInChain(),
    memory: facts.memory ? { ...facts.memory } : MEMORY_OFF,
    // No tool of the register has the permission `search_knowledge` yet (I5).
    knowledge: null,
    governance: resolveGovernance({
      config,
      configHash: facts.configHash,
      policy: facts.policy,
      riskTier: intent.riskTier,
      dataClass: intent.dataClass,
      changeFlags: plan.changeFlags,
      autonomyLevel: facts.autonomyLevel,
    }),
    model_policy: modelPolicy(config, intent.dataClass),
    allowed_models: sortedUnique(facts.allowedModels),
    max_budget_usd: facts.maxBudgetUsd,
    max_iterations: facts.maxIterations,
    max_duration_min: facts.maxDurationMin,
    loop_threshold: config.run.loop_detection.identical_tool_calls_max,
    egress_allowlist: sortedUnique(facts.egressAllowlist),
    issued_at: issuedAt.toISOString(),
    expires_at: expiresAt.toISOString(),
  });
}

/** What the shared parser returns, or the field or invariant it refused. */
function checked(draft: EngineRunContract): EngineRunContract {
  try {
    return parseContract(runContractBytes(draft));
  } catch (error) {
    if (!(error instanceof ParseError)) throw error;
    const { detail } = error;
    const field =
      detail.kind === 'schema'
        ? detail.path
        : detail.kind === 'invariant'
          ? detail.code
          : '(contract)';
    throw new RunContractError(
      'invalid_input',
      `the Run Contract breaks the schema or an invariant at ${field}`,
      field,
    );
  }
}
