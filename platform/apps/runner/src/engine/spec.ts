// The two kinds of container of a ProvEx Engine run (issue #128, ADR-C05 D1, D2): the engine, and one
// container per step. The guard (docker/guard-step.ts) checks both again before they reach Docker.
import type { PollResponse } from '@provex/contracts';

import {
  STATE_PATH,
  STEP_LOG_CONFIG,
  stateMount,
  WORK_PATH,
  type EngineContainerSpec,
  type StepContainerSpec,
} from '../docker/guard-step.js';
import { refuse, SANDBOX_USER, WORKSPACE_PATH } from '../docker/guard.js';
import type { RunNames } from '../names.js';
import type { RunnerSettings, SandboxLimits } from '../settings.js';
import { stepImageRef, type StepImages } from './step-images.js';

/** One command the engine asks for, as its API sends it. Client data: never log it. */
export type StepRequest = NonNullable<PollResponse['step']>;

/** What the containers of one run have in common. */
export interface StepRun {
  readonly names: RunNames;
  readonly labels: Readonly<Record<string, string>>;
  /** Pinned by digest. */
  readonly engineImage: string;
  readonly images: StepImages;
  /** H06: `name:ip` of the containers on the run's network, used only with a sandbox runtime. */
  readonly hosts?: readonly string[];
}

const RANDOM_KEY = /^[A-Za-z0-9_-]{32,128}$/;

function lockedHost(
  limits: SandboxLimits,
  network: string,
  exec: boolean,
  settings: RunnerSettings,
  hosts: readonly string[],
) {
  return {
    NetworkMode: network,
    ReadonlyRootfs: true,
    CapDrop: ['ALL'],
    SecurityOpt: ['no-new-privileges:true'],
    Memory: limits.memoryBytes,
    MemorySwap: limits.memoryBytes,
    NanoCpus: limits.nanoCpus,
    PidsLimit: limits.pids,
    Tmpfs: {
      '/tmp': `rw,${exec ? 'exec' : 'noexec'},nosuid,nodev,size=${String(limits.tmpBytes)},mode=1777,uid=10001,gid=10001`,
    },
    RestartPolicy: { Name: 'no' },
    AutoRemove: false,
    Init: true,
    ...(settings.sandboxRuntime ? { Runtime: settings.sandboxRuntime } : {}),
    ...(settings.sandboxRuntime && network !== 'none' && hosts.length > 0
      ? { ExtraHosts: [...hosts] }
      : {}),
  } as const;
}

export function buildEngineSpec(
  input: Omit<StepRun, 'images'> & { readonly sessionApiKey: string },
  settings: RunnerSettings,
): EngineContainerSpec {
  if (!RANDOM_KEY.test(input.sessionApiKey)) {
    throw new TypeError('the session key must be a random URL-safe string');
  }
  const volume = (Source: string, Target: string) =>
    ({ Type: 'volume', Source, Target, ReadOnly: false }) as const;
  return {
    Image: input.engineImage,
    User: SANDBOX_USER,
    Env: [`SESSION_API_KEY=${input.sessionApiKey}`],
    Labels: input.labels,
    WorkingDir: WORKSPACE_PATH,
    NetworkDisabled: false,
    HostConfig: {
      ...lockedHost(settings.limits, input.names.network, false, settings, input.hosts ?? []),
      Mounts: [
        volume(input.names.volume, WORKSPACE_PATH),
        volume(input.names.stateVolume, STATE_PATH),
      ],
    },
  };
}

/** Throws `runner.docker.spec_refused` for an image or a cache the engine image does not list. */
export function buildStepSpec(
  run: StepRun,
  request: StepRequest,
  settings: RunnerSettings,
): StepContainerSpec {
  const image = run.images.get(request.image) ?? refuse('step_image');
  const fetch = request.kind === 'fetch';
  const state = run.names.stateVolume;
  const [program, ...args] = request.argv;
  const registry = fetch ? settings.npmRegistry : undefined;
  return {
    Image: stepImageRef(run.engineImage, request.image, image.name),
    User: SANDBOX_USER,
    Env: [
      ...request.env.map(({ name, value }) => `${name}=${value}`),
      ...(registry === undefined
        ? []
        : [
            `NPM_CONFIG_REGISTRY=${registry}`,
            `COREPACK_NPM_REGISTRY=${registry.replace(/\/$/, '')}`,
          ]),
    ],
    Labels: run.labels,
    // Always the whole tree: with only the folder mounted, a step could replace the folder with a
    // link to another part of the volume for the next step (ADR-C05 D2).
    WorkingDir: request.folder === '' ? WORK_PATH : `${WORK_PATH}/${request.folder}`,
    NetworkDisabled: false,
    Entrypoint: program === undefined ? [] : [program],
    Cmd: args,
    HostConfig: {
      ...lockedHost(
        settings.stepLimits,
        fetch ? run.names.network : 'none',
        true,
        settings,
        run.hosts ?? [],
      ),
      LogConfig: { Type: 'local', Config: STEP_LOG_CONFIG },
      Mounts: [
        stateMount(state, request.tree, WORK_PATH, false),
        stateMount(state, `${request.tree}/.git`, `${WORK_PATH}/.git`, true),
        ...request.caches.map((name) =>
          stateMount(
            state,
            `cache/${name}`,
            image.caches.get(name) ?? refuse('step_cache'),
            !fetch,
          ),
        ),
        ...image.writable.map((target) => ({
          Type: 'volume' as const,
          Target: target,
          ReadOnly: false as const,
          VolumeOptions: { Labels: run.labels },
        })),
      ],
    },
  };
}
