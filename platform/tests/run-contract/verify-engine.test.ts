// #113, ADR-C06 D2, D5: the runner checks a Run Contract v6 in the engine's order, before it reads
// the stored contract. The checks that need the stored contract: tests/integration/db/runs-engine.test.ts.
import { describe, expect, it } from 'vitest';

import { canonicalJson } from '@provex/config';

import type { PlatformDatabase } from '../../packages/core/src/db/platform-database.js';
import {
  buildEngineRunContract,
  runContractBytes,
  verifyRunContract,
} from '../../packages/core/src/run-contract/index.js';
import { engineFacts } from './engine-helpers.js';
import { FakeTransit, SAMPLE_CONTRACT } from './helpers';

const untouchable = new Proxy({} as PlatformDatabase, {
  get: (_target, prop) => {
    throw new Error(`database touched: ${String(prop)}`);
  },
});

const good = () => structuredClone(buildEngineRunContract(engineFacts()));

/** A database that holds no contract, so nothing can be recorded. */
const empty = {
  forTenant: () => ({ runContracts: { getByRunId: () => Promise.resolve(undefined) } }),
} as unknown as PlatformDatabase;

/** The answer to `contract` signed as it stands, whatever it holds. */
async function answer(contract: unknown): Promise<unknown> {
  const transit = new FakeTransit();
  const { signature } = await transit.sign(Buffer.from(canonicalJson(contract)));
  return verifyRunContract(empty, { contract, signature }, { verifier: transit });
}

describe('verifyRunContract with schema 6, before the stored contract', () => {
  it('gets as far as the stored contract when everything holds', async () => {
    expect(await answer(good())).toEqual({ ok: false, reason: 'unknown_contract' });
  });

  it('refuses one changed character, and reads nothing that is not signed', async () => {
    const transit = new FakeTransit();
    const contract = good();
    const { signature } = await transit.sign(runContractBytes(contract));
    for (const changed of [
      { ...contract, max_iterations: 41 },
      { ...contract, extra: 1 },
      { schema_version: 7 },
    ]) {
      expect(
        await verifyRunContract(
          untouchable,
          { contract: changed, signature },
          { verifier: transit },
        ),
      ).toEqual({ ok: false, reason: 'bad_signature' });
    }
  });

  it('refuses an envelope of the wrong shape', async () => {
    const contract = good();
    for (const envelope of [
      { contract },
      { contract, signature: 'vault:v0:QUJD' },
      { contract, signature: 'vault:v1:QUJD', note: 'x' },
      { contract: { ...contract, max_iterations: Number.NaN }, signature: 'vault:v1:QUJD' },
    ]) {
      expect(
        await verifyRunContract(untouchable, envelope, { verifier: new FakeTransit() }),
      ).toEqual({ ok: false, reason: 'malformed' });
    }
  });

  it.each([1, 7, 60])('refuses signed schema %i as unsupported, whatever its shape', async (v) => {
    expect(await answer({ schema_version: v })).toEqual({
      ok: false,
      reason: 'schema_unsupported',
    });
  });

  it('refuses schema 2, which the worker no longer issues', async () => {
    expect(await answer(SAMPLE_CONTRACT)).toEqual({ ok: false, reason: 'schema_unsupported' });
  });

  it('refuses a fingerprint that is not the one of its components', async () => {
    const contract = good();
    contract.agent.fingerprint = 'f'.repeat(64);
    expect(await answer(contract)).toEqual({ ok: false, reason: 'fingerprint_mismatch' });
  });

  it('refuses signed bytes that break the schema or another invariant', async () => {
    const extra = { ...good(), extra: 1 };
    const unsorted = { ...good(), allowed_tools: ['git', 'editor'] };
    expect(await answer(extra)).toEqual({ ok: false, reason: 'malformed' });
    expect(await answer(unsorted)).toEqual({ ok: false, reason: 'malformed' });
  });

  it.each(['openhands', 'opencode'] as const)('refuses schema 6 for %s', async (adapter) => {
    const contract = good();
    contract.agent.adapter = adapter;
    expect(await answer(contract)).toEqual({ ok: false, reason: 'mismatch' });
  });
});
