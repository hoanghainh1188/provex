// #113, ADR-C06 D1, D3, D6: the control plane builds a Run Contract v6 with every field set, checks
// it with the shared parser and signs its canonical JSON. The signed file is the one the engine
// reads in engine/crates/provex-governed/tests/accept.rs.
import path from 'node:path';

import { parseContract, parseEnvelope } from '@provex/contracts';
import type { DataClass, RiskTier } from '@provex/platform-contracts';
import { describe, expect, it } from 'vitest';

import { builtInChain } from '../../packages/core/src/interceptors/index.js';
import {
  buildEngineRunContract,
  resolveGovernance,
  runContractBytes,
  runContractEnvelopeBytes,
  RunContractError,
} from '../../packages/core/src/run-contract/index.js';
import { engineFacts, fixtureKey, policyOf } from './engine-helpers.js';

const SIGNED = path.resolve(__dirname, '../../../contracts/fixtures/signed');

function fieldOf(build: () => unknown): string | undefined {
  try {
    build();
  } catch (error) {
    if (error instanceof RunContractError && error.code === 'invalid_input') return error.field;
    throw error;
  }
  return 'accepted';
}

const governance = (
  input: {
    riskTier?: RiskTier;
    dataClass?: DataClass;
    changeFlags?: Parameters<typeof resolveGovernance>[0]['changeFlags'];
    autonomyLevel?: 'L1' | 'L2';
  } = {},
  yaml = '',
) =>
  resolveGovernance({
    ...policyOf(yaml),
    riskTier: 'low',
    dataClass: 'internal',
    changeFlags: [],
    autonomyLevel: 'L2',
    ...input,
  });

const modes = (g: ReturnType<typeof governance>) =>
  Object.fromEntries(
    g.action_modes.map((a) => [
      a.action,
      a.block_window_min === null ? a.mode : `${a.mode} ${String(a.block_window_min)}`,
    ]),
  );

describe('building a contract v6', () => {
  it('sets every field, and the shared parser accepts it', () => {
    const contract = buildEngineRunContract(engineFacts());
    expect(parseContract(runContractBytes(contract))).toEqual(contract);
    expect(contract).toMatchObject({
      schema_version: 6,
      correlation_id: '77777777-7777-4777-8777-777777777777',
      branch: 'agent/INT-2026-0001',
      repo_path: 'apps/web',
      agent: {
        adapter: 'provex-engine',
        trust_tier: 'first_party',
        fingerprint_components: {
          runtime_image_digest: `sha256:${'e'.repeat(64)}`,
          model_ref: 'anthropic/claude-haiku-4-5-20251001',
          instructions_sha256: 'c'.repeat(64),
          root_instructions_sha256: 'd'.repeat(64),
          skills: [],
          tools: [],
        },
      },
      allowed_tools: ['editor', 'git'],
      // ADR-C08 D7: the built-in chain, always.
      interceptors: builtInChain(),
      memory: { reason: 'disabled', version: null, set_sha256: null },
      knowledge: null,
      model_policy: { kind: 'any', prefixes: [] },
      allowed_models: ['anthropic/claude-haiku-4-5-20251001', 'self/qwen3-coder'],
      issued_at: '2026-12-27T08:00:00.000Z',
      expires_at: '2026-12-27T08:15:00.000Z', // config run.contract_validity_minutes
    });
  });

  it('puts each granted tool in the fingerprint, sorted by key', () => {
    const grant = (tool_key: string) => ({
      tool_key,
      tool_version: '1.0.0',
      transport: 'http' as const,
      image_digest: `sha256:${'f'.repeat(64)}`,
      permissions: ['read_documents' as const],
      call_rules_sha256: 'a'.repeat(64),
      backing_services: [],
      max_calls: 10,
    });
    const base = engineFacts();
    const tools = ['tool:zeta', 'tool:alpha'];
    const contract = buildEngineRunContract(
      engineFacts({
        agent: { ...base.agent, tools },
        planTools: tools,
        toolGrants: [grant('zeta'), grant('alpha')],
      }),
    );
    expect(contract.tool_grants.map((g) => g.tool_key)).toEqual(['alpha', 'zeta']);
    expect(contract.agent.fingerprint_components.tools).toEqual(
      ['alpha', 'zeta'].map((tool_key) => ({
        tool_key,
        tool_version: '1.0.0',
        image_digest: `sha256:${'f'.repeat(64)}`,
      })),
    );
  });

  it('keeps the memory G4 found', () => {
    const memory = { reason: 'approved' as const, version: 3, set_sha256: 'a'.repeat(64) };
    expect(buildEngineRunContract(engineFacts({ memory })).memory).toEqual(memory);
  });

  it('names what the shared parser refuses, by field or invariant and never by content', () => {
    const base = engineFacts();
    expect(fieldOf(() => buildEngineRunContract(engineFacts({ maxBudgetUsd: '0' })))).toBe(
      '/max_budget_usd',
    );
    // I9: the model of the fingerprint is one of the allowed models.
    const agent = { ...base.agent, modelRef: 'openai/other' };
    expect(fieldOf(() => buildEngineRunContract(engineFacts({ agent })))).toBe('I9');
    // Schema 6 has no '@' in a model name; the platform's own check allows it.
    const allowedModels = [...base.allowedModels, 'vertex/model@001'];
    expect(fieldOf(() => buildEngineRunContract(engineFacts({ allowedModels })))).toMatch(
      /^\/allowed_models\//,
    );
  });
});

describe('the validity of a contract v6', () => {
  it('names the setting when the project asks for more than 24 hours', () => {
    const validity = (minutes: number) =>
      fieldOf(() =>
        buildEngineRunContract(
          engineFacts(policyOf(`run:\n  contract_validity_minutes: ${String(minutes)}\n`)),
        ),
      );
    expect(validity(1440)).toBe('accepted');
    expect(validity(1441)).toBe('run.contract_validity_minutes');
  });
});

describe('governance from the policy of today (ADR-C06 D3)', () => {
  it('maps gates and risk to one mode per action', () => {
    const hotl = { push_branch: 'hotl 240', open_pr: 'hotl 240', post_comment: 'auto' };
    expect(modes(governance({ riskTier: 'low' }))).toEqual({
      ...hotl,
      merge: 'hitl',
      deploy: 'hitl',
    });
    expect(modes(governance({ riskTier: 'medium' }))).toEqual({
      ...hotl,
      merge: 'hitl',
      deploy: 'hitl',
    });
    expect(modes(governance({ riskTier: 'critical' }))).toEqual({
      push_branch: 'hitl',
      open_pr: 'hitl',
      post_comment: 'auto',
      merge: 'dual',
      deploy: 'dual',
    });
  });

  it('forbids push and pull request to a run that only proposes (L1)', () => {
    expect(modes(governance({ riskTier: 'high', autonomyLevel: 'L1' }))).toEqual({
      push_branch: 'forbidden',
      open_pr: 'forbidden',
      post_comment: 'auto',
      merge: 'hitl',
      deploy: 'hitl',
    });
  });

  it('asks for two people to merge when a change flag does', () => {
    expect(modes(governance({ changeFlags: ['payment'] }))).toMatchObject({ merge: 'dual' });
  });

  it('is always prod, with the hash of the configuration the modes came from', () => {
    const { configHash } = policyOf();
    expect(governance()).toMatchObject({
      environment: 'prod',
      risk_tier: 'low',
      policy_sha256: configHash,
    });
  });

  it('gives the block window in minutes of working time, 1440 at most', () => {
    const window = (value: number, unit: string) =>
      modes(
        governance(
          {},
          `oversight:\n  hotl_block_window: { value: ${String(value)}, unit: ${unit} }\n`,
        ),
      ).push_branch;
    expect(window(30, 'minutes')).toBe('hotl 30');
    expect(window(2, 'hours')).toBe('hotl 120');
    expect(window(1, 'days')).toBe('hotl 1440');
    expect(window(1, 'working_days')).toBe('hotl 540'); // 09:00 to 18:00
    expect(window(5, 'working_days')).toBe('hotl 1440');
  });

  it('is auto when the project waits for nobody at G5', () => {
    const yaml =
      'oversight:\n  hotl_block_window_by_gate:\n    G5: { value: 0, unit: working_hours }\n';
    expect(modes(governance({}, yaml))).toMatchObject({ push_branch: 'auto', open_pr: 'auto' });
  });

  it.each([
    ['public', 'public', 'any'],
    ['internal', 'internal', 'any'],
    ['client_confidential', 'confidential', 'any'],
    ['client_restricted', 'restricted', 'local_only'],
  ] as const)('maps data class %s to %s with models: %s', (dataClass, expected, kind) => {
    const base = engineFacts();
    const contract = buildEngineRunContract(engineFacts({ intent: { ...base.intent, dataClass } }));
    expect(contract.governance.data_class).toBe(expected);
    expect(contract.model_policy).toEqual({ kind, prefixes: [] });
  });

  it('never issues a contract for prohibited data', () => {
    expect(fieldOf(() => governance({ dataClass: 'prohibited' }))).toBe('governance.data_class');
  });
});

// The engine accepts this exact file (Rust: `the_engine_accepts_what_the_control_plane_signs`).
// After a wanted change: `pnpm exec vitest run platform/tests/run-contract -u`, and commit it.
describe('the signed fixture', () => {
  it('holds the bytes the control plane signs', async () => {
    const contract = buildEngineRunContract(engineFacts());
    const { signer, publicKeyBase64 } = fixtureKey();
    const { signature } = await signer.sign(runContractBytes(contract));
    const bytes = runContractEnvelopeBytes({ contract, signature });
    expect(parseEnvelope(bytes)).toEqual({ contract, signature });
    await expect(Buffer.from(bytes).toString('utf8')).toMatchFileSnapshot(
      path.join(SIGNED, 'envelope.json'),
    );
    await expect(JSON.stringify({ '1': publicKeyBase64 })).toMatchFileSnapshot(
      path.join(SIGNED, 'keys.json'),
    );
  });
});
