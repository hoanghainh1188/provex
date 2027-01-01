// Shared values for the tests of a ProvEx Engine run's containers (issue #128, ADR-C05 D1, D2).
import {
  parseStepImages,
  runLabels,
  runNames,
  type StepRequest,
  type StepRun,
} from '../../apps/runner/src/index.js';
import { RUN_ID, TENANT_ID } from './helpers.js';

export const OTHER_RUN = '22222222-2222-4222-8222-222222222222';
export const ENGINE_IMAGE = `registry.internal:5000/sdlc/provex-engine:1@sha256:${'e'.repeat(64)}`;
export const RUST = `sha256:${'a'.repeat(64)}`;
export const NODE = `sha256:${'b'.repeat(64)}`;
export const RUST_IMAGE = `registry.internal:5000/sdlc/step-rust@${RUST}`;

export const LABEL_VALUE = {
  version: 1,
  images: {
    [RUST]: {
      name: 'step-rust',
      caches: {
        'cargo-git': '/usr/local/cargo/git',
        'cargo-registry': '/usr/local/cargo/registry',
      },
      writable: ['/home/aegis', '/usr/local/cargo'],
    },
    [NODE]: { name: 'step-node', caches: {}, writable: ['/home/aegis'] },
  },
} as const;

export const images = parseStepImages(JSON.stringify(LABEL_VALUE));

export const stepRun: StepRun = {
  names: runNames(RUN_ID),
  labels: runLabels('sdlc', RUN_ID, TENANT_ID),
  engineImage: ENGINE_IMAGE,
  images,
};

export function request(change: Partial<StepRequest> = {}): StepRequest {
  return {
    step_id: 7,
    kind: 'check',
    image: RUST,
    argv: ['cargo', 'test', '--locked'],
    env: [{ name: 'CI', value: '1' }],
    tree: 'work',
    folder: '',
    caches: ['cargo-registry'],
    timeout_s: 600,
    ...change,
  };
}
