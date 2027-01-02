// What differs between the sandboxes of the agent adapters (#120, ADR-C05 D1): the volumes, the
// container and where the run's change is. Everything else of a sandbox is the same for all.
import type { DockerClient } from '../docker/client.js';
import { WORKSPACE_PATH } from '../docker/guard.js';
import type { RunNames } from '../names.js';
import type { RunnerSettings } from '../settings.js';
import { buildSandboxSpec } from './spec.js';

export interface SandboxContainer {
  readonly names: RunNames;
  readonly labels: Readonly<Record<string, string>>;
  /** Pinned by digest. */
  readonly image: string;
  readonly sessionApiKey: string;
  /** A second random key, for an agent that needs one. */
  readonly agentSecretKey: string;
  readonly hosts: readonly string[];
}

export interface SandboxProfile {
  /** The folder in the container that holds the run's change when the agent is done. */
  readonly changePath: string;
  /** Creates what the container needs besides the workspace volume. */
  readonly createVolumes?: (
    docker: DockerClient,
    settings: RunnerSettings,
    runId: string,
    tenantId: string,
  ) => Promise<void>;
  /** Returns the ID of the created container. */
  readonly createContainer: (
    docker: DockerClient,
    settings: RunnerSettings,
    input: SandboxContainer,
  ) => Promise<string>;
}

/** One container that works in the workspace itself (OpenHands, OpenCode). */
export const workspaceProfile: SandboxProfile = {
  changePath: WORKSPACE_PATH,
  createContainer: (docker, settings, input) =>
    docker.containerCreate(input.names.container, buildSandboxSpec(input, settings)),
};
