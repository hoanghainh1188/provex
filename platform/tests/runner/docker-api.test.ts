// The Docker Engine API version of the runner (issue #128, ADR-C05 D2): `VolumeOptions.Subpath`
// needs 1.45 (Docker Engine 26). An older Engine ignores or refuses it, so the runner does not start.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  assertEngineApi,
  DOCKER_API_VERSION,
  DockerClient,
  isAllowedEndpoint,
} from '../../apps/runner/src/index.js';
import { RUN_ID } from './helpers.js';
import { StubDocker } from './stub-docker.js';

describe('the Docker API version', () => {
  let stub: StubDocker;
  beforeAll(async () => {
    stub = await StubDocker.start();
  });
  afterAll(() => stub.stop());
  const check = () => assertEngineApi(new DockerClient({ socketPath: stub.socketPath }));

  it('is 1.45', () => {
    expect(DOCKER_API_VERSION).toBe('v1.45');
  });

  it.each(['1.45', '1.46', '1.57', '2.0'])('starts on an Engine with API %s', async (version) => {
    stub.apiVersion = version;
    await expect(check()).resolves.toBeUndefined();
  });

  it.each(['1.44', '1.9', '0.99', 'x', undefined])('refuses %s', async (version) => {
    stub.apiVersion = version;
    // An older Engine answers a call with a newer version with 400, and still sends the header.
    stub.failures.set(/^GET \/_ping$/, 400);
    await expect(check()).rejects.toMatchObject({
      key: 'runner.docker.api_too_old',
      params: { required: '1.45' },
    });
    stub.failures.clear();
    await expect(check()).rejects.toMatchObject({ key: 'runner.docker.api_too_old' });
  });
});

describe('the kill endpoint', () => {
  it.each<[string, boolean]>([
    [`sdlc-sandbox-${RUN_ID}`, true],
    [`sdlc-step-${RUN_ID}-1`, true],
    [`sdlc-step-${RUN_ID}-999999`, true],
    [`sdlc-step-${RUN_ID}-0`, false],
    [`sdlc-step-${RUN_ID}-1000000`, false],
    [`sdlc-step-${RUN_ID}`, false],
    [`sdlc-step-${RUN_ID}-1x`, false],
    [`sdlc-tool-${RUN_ID}-docs`, false],
    ['postgres', false],
  ])('%s: %s', (name, allowed) => {
    expect(isAllowedEndpoint('POST', `/containers/${name}/kill`)).toBe(allowed);
  });
});
