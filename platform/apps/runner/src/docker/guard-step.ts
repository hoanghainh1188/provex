// The guards of a ProvEx Engine run (issue #128, ADR-C05 D1, D2, ADR-M25 §2.5), next to the guard of
// the other sandboxes (guard.ts), which they do not change. Allowlists too: a key, a mount or a
// name that is not expected here is refused.
//
// - The engine container holds the run's session key and runs no code of the repository. It has
//   exactly the two volumes of its run.
// - A step container runs **any** command on code of the repository or of the patch. So it has
//   nothing to take and nowhere to go: no secret, no network for a check, and only folders below
//   the state volume of its run, never the change itself (`/state/change`).
import { stepImageRef, type StepImage, type StepImages } from '../engine/step-images.js';
import { LABELS, MANAGED_BY, runIdOfStep, runNames, runOfLabels } from '../names.js';
import type { SandboxRuntime } from '../settings.js';
import {
  assertAuthzAllows,
  checkExtraHosts,
  checkRuntime,
  HOST_KEYS,
  PINNED,
  positiveInt,
  refuse,
  sameList,
  SANDBOX_HOST_KEYS,
  SANDBOX_USER,
  TMPFS_OPTIONS,
  TOP_KEYS,
  WORKSPACE_PATH,
  type ContainerSpec,
} from './guard.js';

/** Where the engine container has the state volume of its run. */
export const STATE_PATH = '/state';
/** Where a step container has its tree: always the whole tree. */
export const WORK_PATH = '/work';
/** The engine container gets no other variable: the virtual key comes with `start` (ADR-C05 D4). */
export const ENGINE_ENV_ALLOWLIST = ['SESSION_API_KEY'] as const;
/** The variables the engine may ask for. Never a key, a token or an address. */
export const STEP_ENV_ALLOWLIST = [
  'CARGO_NET_OFFLINE',
  'CI',
  'DBT_SEND_ANONYMOUS_USAGE_STATS',
  'DO_NOT_TRACK',
  'LANG',
  'LC_ALL',
  'PIP_NO_INDEX',
  'RUST_BACKTRACE',
  'TZ',
  'UV_OFFLINE',
] as const;
/** The runner adds these to a `fetch`: the package proxy. The engine cannot ask for them. */
export function fetchEnv(npmRegistry: string | undefined): readonly string[] {
  if (npmRegistry === undefined) return [];
  return [
    `NPM_CONFIG_REGISTRY=${npmRegistry}`,
    `COREPACK_NPM_REGISTRY=${npmRegistry.replace(/\/$/, '')}`,
  ];
}

/**
 * The log of a step: at most two files, so a step that prints without end cannot fill the disk.
 * Docker reads `64m` as 64,000,000 bytes.
 */
const STEP_LOG_FILE_MB = 64;
export const STEP_LOG_FILE_BYTES = STEP_LOG_FILE_MB * 1_000_000;
export const STEP_LOG_CONFIG = {
  'max-size': `${String(STEP_LOG_FILE_MB)}m`,
  'max-file': '2',
  compress: 'false',
} as const;

export type StepKind = 'check' | 'fetch';
export type StepTree = 'work' | 'base';

/** A folder of the state volume. `NoCopy`: an empty cache is never filled from the image. */
export interface StateMount {
  readonly Type: 'volume';
  readonly Source: string;
  readonly Target: string;
  readonly ReadOnly: boolean;
  readonly VolumeOptions: { readonly NoCopy: true; readonly Subpath: string };
}

/** A volume without a name: filled from the image, removed with the container. */
export interface TemporaryMount {
  readonly Type: 'volume';
  readonly Target: string;
  readonly ReadOnly: false;
  readonly VolumeOptions: { readonly Labels: Readonly<Record<string, string>> };
}

type LockedHost = Omit<ContainerSpec['HostConfig'], 'Mounts'>;

/** The engine container: a sandbox with a second volume. Its command is the image's own. */
export type EngineContainerSpec = ContainerSpec;

export interface StepContainerSpec extends Omit<ContainerSpec, 'HostConfig'> {
  readonly Entrypoint: readonly string[];
  readonly Cmd: readonly string[];
  readonly HostConfig: LockedHost & {
    readonly LogConfig: { readonly Type: 'local'; readonly Config: typeof STEP_LOG_CONFIG };
    readonly Mounts: readonly (StateMount | TemporaryMount)[];
  };
}

/** What the guard knows apart from the spec. */
export interface StepContext {
  readonly kind: StepKind;
  readonly engineImage: string;
  /** From the label of that engine image. */
  readonly images: StepImages;
  /** The package proxy a `fetch` is given (`SDLC_RUNNER_NPM_REGISTRY`). */
  readonly npmRegistry: string | undefined;
}

const STEP_TOP_KEYS = new Set([...TOP_KEYS, 'Entrypoint', 'Cmd']);
const ENGINE_HOST_KEYS = SANDBOX_HOST_KEYS;
const STEP_HOST_KEYS = new Set([...HOST_KEYS, 'Runtime', 'ExtraHosts', 'LogConfig']);
/** As `repo_path` in contracts/schema/common.schema.json, below `/work`. */
const WORK_FOLDER = /^\/work(?:\/(?!\.\.?(?:\/|$))[A-Za-z0-9_.@+-]+)*$/;

type Raw = Readonly<Record<string, unknown>>;

/**
 * The same object, whatever the order of its keys. The keys must be the same too: one with the value
 * undefined never reaches Docker, so it must not stand in for a missing field.
 */
function sameObject(actual: unknown, expected: unknown): boolean {
  if (actual === null || typeof actual !== 'object') return actual === expected;
  if (expected === null || typeof expected !== 'object') return false;
  const keys = Object.keys(actual);
  return (
    Array.isArray(actual) === Array.isArray(expected) &&
    keys.length === Object.keys(expected).length &&
    keys.every(
      (key) =>
        Object.hasOwn(expected, key) && sameObject((actual as Raw)[key], (expected as Raw)[key]),
    )
  );
}

/** What both containers share with every sandbox: user, root, capabilities, limits, labels. */
function checkLockedDown(
  raw: Raw,
  runId: string,
  keys: { readonly top: ReadonlySet<string>; readonly host: ReadonlySet<string> },
  runtime: SandboxRuntime | undefined,
): Raw {
  const host = (raw.HostConfig ?? {}) as Raw;
  assertAuthzAllows('POST', '/containers/create', raw);
  if (Object.keys(raw).some((key) => !keys.top.has(key))) refuse('unknown_option');
  if (Object.keys(host).some((key) => !keys.host.has(key))) refuse('unknown_host_option');
  checkRuntime(host, runtime);
  checkExtraHosts(host, runtime);
  if (raw.User !== SANDBOX_USER) refuse('user');
  if (raw.NetworkDisabled !== false) refuse('network_disabled');
  // All four labels, so that the clean-up after a crash finds the container (ADR-M25 §2.8).
  const labels = (raw.Labels ?? {}) as Readonly<Record<string, string>>;
  const instance = labels[LABELS.instance];
  if (labels[LABELS.managed] !== MANAGED_BY || typeof instance !== 'string' || instance === '') {
    refuse('labels');
  }
  if (runOfLabels(labels, instance)?.runId !== runId) refuse('labels');
  if (host.ReadonlyRootfs !== true) refuse('read_only');
  if (!sameList(host.CapDrop, ['ALL'])) refuse('capabilities');
  if (!sameList(host.SecurityOpt, ['no-new-privileges:true'])) refuse('security_opt');
  if (!positiveInt(host.Memory) || host.MemorySwap !== host.Memory) refuse('memory');
  if (!positiveInt(host.NanoCpus)) refuse('cpus');
  if (!positiveInt(host.PidsLimit)) refuse('pids');
  if (
    !sameObject(host.RestartPolicy, { Name: 'no' }) ||
    host.AutoRemove !== false ||
    host.Init !== true
  ) {
    refuse('lifecycle');
  }
  const tmpfs = Object.entries((host.Tmpfs ?? {}) as Readonly<Record<string, string>>);
  if (tmpfs.length !== 1 || tmpfs[0]![0] !== '/tmp' || !TMPFS_OPTIONS.test(tmpfs[0]![1])) {
    refuse('tmpfs');
  }
  return host;
}

/** `exact`: entries that are allowed only with this value. */
function checkEnv(env: unknown, allowed: readonly string[], exact: readonly string[] = []): void {
  if (!Array.isArray(env)) return refuse('env');
  const names = (env as readonly unknown[]).map((entry) =>
    typeof entry === 'string' && entry.includes('=') ? entry.slice(0, entry.indexOf('=')) : '',
  );
  if (env.some((entry, i) => !allowed.includes(names[i]!) && !exact.includes(entry as string))) {
    refuse('env');
  }
  if (new Set(names).size !== names.length) refuse('env');
}

/**
 * Throws `runner.docker.spec_refused` unless the container is the engine of one run: hardened like
 * a sandbox, on the run's network, with exactly the two volumes of that run.
 */
export function assertSafeEngineSpec(
  name: string,
  spec: EngineContainerSpec,
  runtime?: SandboxRuntime,
): void {
  const raw = spec as unknown as Raw;
  const match = /^sdlc-sandbox-(.+)$/.exec(name);
  if (!match) return refuse('name');
  const names = runNames(match[1]!);
  const host = checkLockedDown(
    raw,
    names.runId,
    { top: TOP_KEYS, host: ENGINE_HOST_KEYS },
    runtime,
  );
  if (typeof raw.Image !== 'string' || !PINNED.test(raw.Image)) refuse('image_not_pinned');
  if (raw.WorkingDir !== WORKSPACE_PATH) refuse('working_dir');
  if (host.NetworkMode !== names.network) refuse('network');
  checkEnv(raw.Env, ENGINE_ENV_ALLOWLIST);
  const volume = (Source: string, Target: string) => ({
    Type: 'volume',
    Source,
    Target,
    ReadOnly: false,
  });
  const expected = [volume(names.volume, WORKSPACE_PATH), volume(names.stateVolume, STATE_PATH)];
  if (!sameObject(host.Mounts, expected)) refuse('mounts');
}

/** A mount of `folder` of the run's state volume, as the only accepted shape. */
export function stateMount(
  source: string,
  folder: string,
  target: string,
  readOnly: boolean,
): StateMount {
  return {
    Type: 'volume',
    Source: source,
    Target: target,
    ReadOnly: readOnly,
    VolumeOptions: { NoCopy: true, Subpath: folder },
  };
}

function checkStepMounts(
  mounts: unknown,
  stateVolume: string,
  kind: StepKind,
  image: StepImage,
  labels: unknown,
): void {
  if (!Array.isArray(mounts)) return refuse('mounts');
  const [tree, git, ...rest] = mounts as readonly unknown[];
  // A fetch never runs on the patch: it has a network (ADR-C05 D2).
  const trees: readonly StepTree[] = kind === 'fetch' ? ['base'] : ['work', 'base'];
  const own = trees.some(
    (name) =>
      sameObject(tree, stateMount(stateVolume, name, WORK_PATH, false)) &&
      sameObject(git, stateMount(stateVolume, `${name}/.git`, `${WORK_PATH}/.git`, true)),
  );
  if (!own) refuse('mounts');
  const allowed: readonly (StateMount | TemporaryMount)[] = [
    ...[...image.caches].map(([name, target]) =>
      stateMount(stateVolume, `cache/${name}`, target, kind !== 'fetch'),
    ),
    ...image.writable.map((target) => ({
      Type: 'volume' as const,
      Target: target,
      ReadOnly: false as const,
      VolumeOptions: { Labels: labels as Readonly<Record<string, string>> },
    })),
  ];
  const used = rest.map((mount) => allowed.findIndex((each) => sameObject(mount, each)));
  if (used.includes(-1) || new Set(used).size !== used.length) refuse('mounts');
}

/**
 * Throws `runner.docker.spec_refused` unless the container is one step of one run (ADR-C05 D2): an
 * image of the engine image's label, any command, no secret, and only the folders of the run that
 * its kind may see.
 */
export function assertSafeStepSpec(
  name: string,
  spec: StepContainerSpec,
  context: StepContext,
  runtime?: SandboxRuntime,
): void {
  const raw = spec as unknown as Raw;
  const runId = runIdOfStep(name);
  if (runId === undefined) return refuse('name');
  const names = runNames(runId);
  const host = checkLockedDown(raw, runId, { top: STEP_TOP_KEYS, host: STEP_HOST_KEYS }, runtime);

  const reference = typeof raw.Image === 'string' ? raw.Image : '';
  const digest = reference.slice(reference.indexOf('@') + 1);
  const image = context.images.get(digest);
  if (!image || reference !== stepImageRef(context.engineImage, digest, image.name)) {
    return refuse('step_image');
  }
  const command = [raw.Entrypoint, raw.Cmd].map((part) =>
    Array.isArray(part) && part.every((arg) => typeof arg === 'string') ? part.length : -1,
  );
  // An empty entrypoint would run the image's own.
  if (command[0] !== 1 || command[1]! < 0) refuse('step_command');
  if (typeof raw.WorkingDir !== 'string' || !WORK_FOLDER.test(raw.WorkingDir)) {
    refuse('working_dir');
  }
  if (host.NetworkMode !== (context.kind === 'fetch' ? names.network : 'none')) refuse('network');
  checkEnv(
    raw.Env,
    STEP_ENV_ALLOWLIST,
    context.kind === 'fetch' ? fetchEnv(context.npmRegistry) : [],
  );
  if (!sameObject(host.LogConfig, { Type: 'local', Config: STEP_LOG_CONFIG })) {
    refuse('log_config');
  }
  checkStepMounts(host.Mounts, names.stateVolume, context.kind, image, raw.Labels);
}
