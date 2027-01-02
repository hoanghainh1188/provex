// The sandbox of a ProvEx Engine run (#120, ADR-C05 D1, D2): the engine container with the repository
// and its state volume. The change is in the state volume, which only the engine writes.
import { STATE_PATH } from '../docker/guard-step.js';
import type { SandboxProfile } from '../sandbox/profile.js';
import { buildEngineSpec } from './spec.js';
import { createStateVolume } from './steps.js';

export const engineProfile: SandboxProfile = {
  changePath: `${STATE_PATH}/change`,
  createVolumes: createStateVolume,
  createContainer: (docker, settings, { image, ...input }) =>
    docker.engineContainerCreate(
      input.names.container,
      buildEngineSpec({ ...input, engineImage: image }, settings),
    ),
};
