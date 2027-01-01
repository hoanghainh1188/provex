// Test helpers for Run Contract v6 (#113, ADR-C06): the facts of a sample contract, and a signer
// whose key comes from a fixed sentence, so the signed fixture is the same on every machine.
import crypto from 'node:crypto';

import { createSimplePolicyEngine } from '@provex/adapter-policy-simple';
import { loadProjectConfig } from '@provex/config';
import type { RunContractSigner } from '@provex/platform-contracts';

import type { EngineContractFacts } from '../../packages/core/src/run-contract/index.js';

/** The policy facts of a project with this override YAML. */
export function policyOf(yaml = ''): Pick<EngineContractFacts, 'config' | 'configHash' | 'policy'> {
  const loaded = loadProjectConfig(yaml);
  if (!loaded.ok) throw new Error('bad test config');
  const { config, configHash } = loaded;
  return { config, configHash, policy: createSimplePolicyEngine({ config }) };
}

export function engineFacts(overrides: Partial<EngineContractFacts> = {}): EngineContractFacts {
  return {
    ...policyOf(),
    runId: '11111111-1111-4111-8111-111111111111',
    correlationId: '77777777-7777-4777-8777-777777777777',
    tenantId: '33333333-3333-4333-8333-333333333333',
    projectId: '44444444-4444-4444-8444-444444444444',
    repo: 'org/pilot-order-inventory',
    repoPath: 'apps/web',
    baseSha: 'a'.repeat(40),
    intent: {
      id: '22222222-2222-4222-8222-222222222222',
      code: 'INT-2026-0001',
      riskTier: 'low',
      dataClass: 'internal',
    },
    plan: {
      id: '55555555-5555-4555-8555-555555555555',
      sha256: 'b'.repeat(64),
      plannedFiles: ['apps/web/src/products/**'],
      changeFlags: [],
    },
    agent: {
      id: '66666666-6666-4666-8666-666666666666',
      version: '1.4.0',
      instructionsSha256: 'c'.repeat(64),
      rootInstructionsSha256: 'd'.repeat(64),
      tools: ['shell:test', 'git', 'editor', 'browser'],
      runtimeImageDigest: `sha256:${'e'.repeat(64)}`,
      modelRef: 'anthropic/claude-haiku-4-5-20251001',
    },
    planTools: ['git', 'editor'],
    toolGrants: [],
    autonomyLevel: 'L2',
    maxBudgetUsd: '2.5',
    maxIterations: 40,
    maxDurationMin: 45,
    allowedModels: ['self/qwen3-coder', 'anthropic/claude-haiku-4-5-20251001'],
    egressAllowlist: ['litellm:4000'],
    issuedAt: new Date('2026-12-27T08:00:00.000Z'),
    ...overrides,
  };
}

/** DER header of an Ed25519 private key; the 32 bytes of the seed follow it. */
const PKCS8_ED25519 = Buffer.from('302e020100300506032b657004220420', 'hex');

/** A key for tests only: anybody can make it from this sentence, and no platform trusts it. */
export function fixtureKey(): { signer: RunContractSigner; publicKeyBase64: string } {
  const seed = crypto.createHash('sha256').update('provex signed fixture, not a secret').digest();
  const privateKey = crypto.createPrivateKey({
    key: Buffer.concat([PKCS8_ED25519, seed]),
    format: 'der',
    type: 'pkcs8',
  });
  const spki = crypto.createPublicKey(privateKey).export({ format: 'der', type: 'spki' });
  return {
    signer: {
      sign: (payload) =>
        Promise.resolve({
          signature: `vault:v1:${crypto.sign(null, payload, privateKey).toString('base64')}`,
          keyVersion: 1,
        }),
    },
    publicKeyBase64: spki.subarray(spki.length - 32).toString('base64'),
  };
}
