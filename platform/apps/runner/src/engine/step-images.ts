// The label `dev.provex.step-images` of the engine image (issue #128, ADR-C05 D2): the only images
// a step container may use, with the place of their caches and the folders they may write. The
// engine image is pinned by digest, so the label is fixed with it.
import { RunnerError } from '../errors.js';

export const STEP_IMAGES_LABEL = 'dev.provex.step-images';
const MAX_LABEL_BYTES = 64 * 1024;

export interface StepImage {
  /** Last part of the repository name; registry and namespace are those of the engine image. */
  readonly name: string;
  /** Name of a cache → where it is mounted. */
  readonly caches: ReadonlyMap<string, string>;
  /** Folders of the image that get a temporary volume, because the root is read-only. */
  readonly writable: readonly string[];
}

/** By image digest (`sha256:<64 hex>`). */
export type StepImages = ReadonlyMap<string, StepImage>;

const DIGEST = /^sha256:[0-9a-f]{64}$/;
const IMAGE_NAME = /^[a-z0-9]+(?:[._-][a-z0-9]+)*$/;
/** As `key` in contracts/schema/common.schema.json. */
const CACHE_NAME = /^[a-z][a-z0-9-]{1,62}$/;
/** Absolute, plain names only: no `..`, no empty part, no trailing slash. */
const FOLDER = /^(?:\/(?!\.\.?(?:\/|$))[A-Za-z0-9_.@+-]+)+$/;
const RESERVED = /^\/(?:work|tmp|proc|sys|dev)(?:\/|$)/;

function invalid(): never {
  throw new RunnerError('runner.step_images_invalid', { label: STEP_IMAGES_LABEL });
}

function record(value: unknown, keys?: readonly string[]): Readonly<Record<string, unknown>> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return invalid();
  if (keys !== undefined) {
    const own = Object.keys(value);
    if (own.length !== keys.length || !keys.every((key) => own.includes(key))) invalid();
  }
  return value as Readonly<Record<string, unknown>>;
}

function folder(value: unknown): string {
  if (typeof value !== 'string' || !FOLDER.test(value) || RESERVED.test(value)) return invalid();
  return value;
}

function parseImage(value: unknown): StepImage {
  const raw = record(value, ['name', 'caches', 'writable']);
  if (typeof raw.name !== 'string' || !IMAGE_NAME.test(raw.name)) return invalid();
  const caches = Object.entries(record(raw.caches)).map(([name, path]): [string, string] => {
    if (!CACHE_NAME.test(name)) invalid();
    return [name, folder(path)];
  });
  if (!Array.isArray(raw.writable)) return invalid();
  const writable = raw.writable.map(folder);
  const paths = [...caches.map(([, path]) => path), ...writable];
  if (new Set(paths).size !== paths.length) invalid();
  return { name: raw.name, caches: new Map(caches), writable };
}

/** Reads the label; throws `runner.step_images_invalid` for anything but the exact format. */
export function parseStepImages(label: string | undefined): StepImages {
  if (label === undefined || Buffer.byteLength(label) > MAX_LABEL_BYTES) return invalid();
  let document: unknown;
  try {
    document = JSON.parse(label);
  } catch {
    return invalid();
  }
  const raw = record(document, ['version', 'images']);
  const entries = Object.entries(record(raw.images));
  if (raw.version !== 1 || entries.length === 0) return invalid();
  return new Map(
    entries.map(([digest, image]): [string, StepImage] => {
      if (!DIGEST.test(digest)) invalid();
      return [digest, parseImage(image)];
    }),
  );
}

/** `registry:5000/sdlc/provex-engine@…` and `step-rust` → `registry:5000/sdlc/step-rust@<digest>`. */
export function stepImageRef(engineImage: string, digest: string, name: string): string {
  const at = engineImage.indexOf('@');
  if (at < 0) throw new RunnerError('runner.docker.image_not_pinned');
  const repository = engineImage.slice(0, at);
  return `${repository.slice(0, repository.lastIndexOf('/') + 1)}${name}@${digest}`;
}
