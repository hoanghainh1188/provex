// One view of a Run Contract for the code that runs, checks and publishes a run, whatever the
// schema (#120, ADR-C06 section 4): schemas 3 to 5 as they are, schema 6 with its fields at the
// same names. Only for reading: the signed contract is the stored one.
import type { RunContractAutonomy, RunContractView, ToolGrant } from '@provex/platform-contracts';
import { isToolPermission } from '@provex/platform-contracts';

import type { AnyRunContract, EngineRunContract } from './canonical.js';
import { parseStoredContract } from './stored.js';

/** An L1 run is a proposal: nothing of it is pushed (`resolveGovernance`, ADR-M33 §2.9). */
function autonomyOf({ governance }: EngineRunContract): RunContractAutonomy {
  const push = governance.action_modes.find((entry) => entry.action === 'push_branch');
  return push?.mode === undefined || push.mode === 'forbidden' ? 'L1' : 'L2';
}

/** Without the permissions this platform cannot enforce yet: it then grants less, never more. */
function grantsOf(contract: EngineRunContract): ToolGrant[] {
  return contract.tool_grants.map((grant) => ({
    ...grant,
    permissions: grant.permissions.filter(isToolPermission),
  }));
}

/** `disabled` is how schema 6 says what schema 5 says by leaving the block out. */
function memoryOf({ memory }: EngineRunContract): Pick<RunContractView, 'memory'> {
  const { reason, version, set_sha256 } = memory;
  return reason === 'disabled' ? {} : { memory: { reason, version, set_sha256 } };
}

export function contractView(contract: AnyRunContract): RunContractView {
  if (contract.schema_version !== 6) return contract;
  return {
    schema_version: contract.schema_version,
    run_id: contract.run_id,
    intent_id: contract.intent_id,
    tenant_id: contract.tenant_id,
    project_id: contract.project_id,
    repo: contract.repo,
    base_sha: contract.base_sha,
    branch: contract.branch,
    repo_path: contract.repo_path,
    plan_id: contract.plan_id,
    plan_sha256: contract.plan_sha256,
    planned_files: contract.planned_files,
    agent_id: contract.agent.agent_id,
    agent_version: contract.agent.agent_version,
    agent_adapter: contract.agent.adapter,
    allowed_tools: contract.allowed_tools,
    tool_grants: grantsOf(contract),
    ...memoryOf(contract),
    autonomy_level: autonomyOf(contract),
    max_budget_usd: contract.max_budget_usd,
    max_iterations: contract.max_iterations,
    max_duration_min: contract.max_duration_min,
    loop_threshold: contract.loop_threshold,
    allowed_models: contract.allowed_models,
    egress_allowlist: contract.egress_allowlist,
  };
}

/** The view of a stored contract, or undefined when it is not a valid one of its schema. */
export function readContractView(stored: unknown): RunContractView | undefined {
  const contract = parseStoredContract(stored);
  return contract && contractView(contract);
}
