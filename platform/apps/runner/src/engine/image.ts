// The engine image of a run (#120, ADR-C07 D2): the name from the agent register, the digest from the
// signed contract. Checked before the clone, with what else the engine needs to start.
import type { AnyRunContract, TenantScope } from '@provex/core';

import { ProvisioningError } from '../sandbox/lifecycle.js';
import type { RunnerSettings } from '../settings.js';

export async function engineImage(
  scope: TenantScope,
  contract: AnyRunContract,
  settings: Pick<RunnerSettings, 'contractPublicKeys'>,
): Promise<string> {
  // The agent of a contract v6 is the engine, and only its contract is v6 (ADR-C06 D2).
  if (contract.schema_version !== 6) throw new ProvisioningError('adapter_unavailable');
  const signed = (await scope.runContracts.getByRunId(contract.run_id))?.key_version;
  if (!settings.contractPublicKeys.some(({ version }) => version === signed)) {
    throw new ProvisioningError('public_key_missing');
  }
  const digest = contract.agent.fingerprint_components.runtime_image_digest;
  const agent = await scope.agents.getById(contract.agent.agent_id);
  // A new image since G4 is a new version of the agent, which this contract does not name.
  if (!agent?.runtime_image_ref || agent.runtime_image_digest !== digest) {
    throw new ProvisioningError('image_unavailable');
  }
  return `${agent.runtime_image_ref}@${digest}`;
}
