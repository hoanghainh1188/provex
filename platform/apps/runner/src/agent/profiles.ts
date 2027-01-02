// The sandbox of each agent adapter (#120, ADR-C05): its profile and where its image comes from. With
// the adapter itself (`main.ts`) this is all the runner registers for an agent.
import {
  sandboxImageFor,
  type AgentAdapterCode,
  type ProjectConfig,
  type SandboxAdapterCode,
} from '@provex/platform-contracts';
import { loadEffectiveConfig, type AnyRunContract, type TenantScope } from '@provex/core';

import { engineImage } from '../engine/image.js';
import { engineProfile } from '../engine/profile.js';
import { ProvisioningError } from '../sandbox/lifecycle.js';
import { workspaceProfile, type SandboxProfile } from '../sandbox/profile.js';
import type { RunnerSettings } from '../settings.js';

export interface RunProfile extends SandboxProfile {
  /** The image of a run, pinned by digest. Throws a `ProvisioningError`. */
  readonly imageOf: (
    scope: TenantScope,
    contract: AnyRunContract,
    settings: RunnerSettings,
  ) => Promise<string>;
}

/** The project's image for the adapter (X03, QUESTIONS #522, #528). */
function projectImage(adapter: SandboxAdapterCode): RunProfile['imageOf'] {
  return async (scope, contract) => {
    let sandbox: ProjectConfig['sandbox'];
    try {
      ({ sandbox } = (await loadEffectiveConfig(scope.projectConfigs, contract.project_id)).config);
    } catch {
      throw new ProvisioningError('config_unavailable');
    }
    const image = sandboxImageFor(sandbox, adapter);
    if (image === undefined) throw new ProvisioningError('image_not_configured');
    return image;
  };
}

export const RUN_PROFILES: Readonly<Record<AgentAdapterCode, RunProfile>> = {
  openhands: { ...workspaceProfile, imageOf: projectImage('openhands') },
  opencode: { ...workspaceProfile, imageOf: projectImage('opencode') },
  'provex-engine': { ...engineProfile, imageOf: engineImage },
};
