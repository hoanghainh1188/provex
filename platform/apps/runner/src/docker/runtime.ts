// The checks of the Docker Engine at start: its API version (#128), then the sandbox runtime.
//
// The sandbox runtime check at start (task H06, ADR-M25 §2.12). With `SDLC_RUNNER_SANDBOX_RUNTIME`
// set, the runner starts only when the Engine lists that runtime and is not rootless: gVisor and
// Kata need a rootful Engine for the run's own network (QUESTIONS #701). Without the setting, the
// runner does not ask the Engine anything more.
import { RunnerError } from '../errors.js';
import type { SandboxRuntime } from '../settings.js';
import { DOCKER_API_VERSION, type EngineInfo } from './client.js';

export interface EngineApiReader {
  engineApiVersion(): Promise<string | undefined>;
}

/** Throws unless the Engine speaks the runner's API version or a newer one (#128, ADR-C05 D2). */
export async function assertEngineApi(docker: EngineApiReader): Promise<void> {
  const required = DOCKER_API_VERSION.slice(1);
  const [major, minor] = required.split('.').map(Number) as [number, number];
  const match = /^([0-9]{1,3})\.([0-9]{1,4})$/.exec((await docker.engineApiVersion()) ?? '');
  const actual = [Number(match?.[1]), Number(match?.[2])] as const;
  if (actual[0] > major || (actual[0] === major && actual[1] >= minor)) return;
  throw new RunnerError('runner.docker.api_too_old', { required });
}

export interface EngineInfoReader {
  engineInfo(): Promise<EngineInfo>;
}

/** Throws unless the Engine can run the configured sandbox runtime. No-op without one. */
export async function assertEngineRuntime(
  docker: EngineInfoReader,
  runtime: SandboxRuntime | undefined,
): Promise<void> {
  if (runtime === undefined) return;
  const info = await docker.engineInfo();
  if (!info.runtimes.includes(runtime)) {
    throw new RunnerError('runner.docker.runtime_missing', { runtime });
  }
  if (info.rootless) throw new RunnerError('runner.docker.runtime_rootless', { runtime });
}
