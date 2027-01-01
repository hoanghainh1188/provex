// The label `dev.provex.step-images` of the engine image (issue #128, ADR-C05 D2).
import { describe, expect, it } from 'vitest';

import { parseStepImages, RunnerError, stepImageRef } from '../../apps/runner/src/index.js';
import { LABEL_VALUE, NODE, RUST } from './step-helpers.js';

interface RawImage {
  [key: string]: unknown;
  caches: Record<string, unknown>;
  writable: unknown;
}
interface RawLabel {
  [key: string]: unknown;
  images: Record<string, RawImage>;
}
const label = (change: (raw: RawLabel, rust: RawImage) => void): string => {
  const raw = structuredClone(LABEL_VALUE) as unknown as RawLabel;
  change(raw, raw.images[RUST]!);
  return JSON.stringify(raw);
};

describe('the label of the step images', () => {
  it('gives the name, the caches and the writable folders of each image', () => {
    const images = parseStepImages(JSON.stringify(LABEL_VALUE));
    expect([...images.keys()].sort()).toEqual([RUST, NODE].sort());
    expect(images.get(RUST)).toEqual({
      name: 'step-rust',
      caches: new Map(Object.entries(LABEL_VALUE.images[RUST]!.caches)),
      writable: ['/home/aegis', '/usr/local/cargo'],
    });
  });

  it.each<[string, string | undefined]>([
    ['no label', undefined],
    ['not JSON', '{'],
    ['not an object', '[]'],
    ['null', 'null'],
    ['another version', label((raw) => (raw.version = 2))],
    ['an unknown key', label((raw) => (raw.extra = 1))],
    ['no image', label((raw) => (raw.images = {}))],
    ['a tag for a digest', label((raw, rust) => (raw.images = { 'step-rust:1': rust }))],
    ['an unknown key of an image', label((_raw, rust) => (rust.user = 'root'))],
    ['a name with a registry', label((_raw, rust) => (rust.name = 'evil.example/step-rust'))],
    ['a name with a tag', label((_raw, rust) => (rust.name = 'step-rust:1'))],
    ['a cache name with a path', label((_raw, rust) => (rust.caches = { '../change': '/c' }))],
    ['a cache name of one letter', label((_raw, rust) => (rust.caches = { c: '/c' }))],
    ['a relative path', label((_raw, rust) => (rust.writable = ['home']))],
    ['a path with ..', label((_raw, rust) => (rust.writable = ['/home/../etc']))],
    ['the root folder', label((_raw, rust) => (rust.writable = ['/']))],
    ['a folder below /work', label((_raw, rust) => (rust.writable = ['/work/target']))],
    ['/tmp', label((_raw, rust) => (rust.writable = ['/tmp']))],
    ['a cache below /proc', label((_raw, rust) => (rust.caches = { npm: '/proc/x' }))],
    ['the same path twice', label((_raw, rust) => (rust.caches = { npm: '/home/aegis' }))],
    ['a label larger than 64 KiB', JSON.stringify(LABEL_VALUE) + ' '.repeat(65_536)],
  ])('refuses %s', (_name, value) => {
    expect(() => parseStepImages(value)).toThrow(RunnerError);
    expect(() => parseStepImages(value)).toThrow(/dev\.provex\.step-images/);
  });
});

describe('the name of a step image', () => {
  it.each([
    [`registry:5000/sdlc/provex-engine@${NODE}`, `registry:5000/sdlc/step-rust@${RUST}`],
    [`registry:5000/sdlc/provex-engine:1.2@${NODE}`, `registry:5000/sdlc/step-rust@${RUST}`],
    [`provex-engine@${NODE}`, `step-rust@${RUST}`],
  ])('takes the registry and the namespace of %s', (engine, expected) => {
    expect(stepImageRef(engine, RUST, 'step-rust')).toBe(expected);
  });

  it('needs an engine image pinned by digest', () => {
    expect(() => stepImageRef('registry:5000/sdlc/provex-engine', RUST, 'step-rust')).toThrow(
      RunnerError,
    );
  });
});
