// Removing the step containers of a ProvEx Engine run (issue #128, ADR-C05 D8).
import type { DockerClient } from '../docker/client.js';
import { LABELS, MANAGED_BY } from '../names.js';

/**
 * Removes every step container of a run, found by the run's label and its name (ADR-C05 D8). Runs in
 * `teardownSandbox`, so also after a crash of the runner. Every container is tried; the first error
 * is thrown at the end.
 */
export async function teardownSteps(docker: DockerClient, runId: string): Promise<void> {
  const prefix = `sdlc-step-${runId}-`;
  let firstError: Error | undefined;
  for (const container of await docker.containerList({ [LABELS.runId]: runId })) {
    const name = (container.Names ?? [])
      .map((each) => each.replace(/^\//, ''))
      .find((each) => each.startsWith(prefix));
    if (name === undefined) continue;
    try {
      await docker.containerRemove(name);
    } catch (error) {
      firstError ??= error instanceof Error ? error : new Error('step teardown failed');
    }
  }
  if (firstError !== undefined) throw firstError;
}

/** What Docker calls a volume without a name. */
const TEMPORARY_VOLUME = /^[0-9a-f]{64}$/;

/**
 * Removes the temporary volumes of a run that outlived their containers: Docker reports a container
 * as removed even when its volume could not be. Call it after every container of the run is gone.
 * Every volume is tried; the first error is thrown at the end.
 */
export async function teardownTemporaryVolumes(docker: DockerClient, runId: string): Promise<void> {
  const volumes = await docker.volumeList({
    [LABELS.managed]: MANAGED_BY,
    [LABELS.runId]: runId,
  });
  let firstError: Error | undefined;
  for (const { Name } of volumes) {
    if (!TEMPORARY_VOLUME.test(Name)) continue;
    try {
      await docker.volumeRemove(Name);
    } catch (error) {
      firstError ??= error instanceof Error ? error : new Error('volume teardown failed');
    }
  }
  if (firstError !== undefined) throw firstError;
}
