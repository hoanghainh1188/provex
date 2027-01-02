// #122 (ADR-C08 D5): the residency guard. The cases of `engine/crates/aegis-provider/src/guard.rs`
// come first, with its names of models.
import type { ProviderType } from '@provex/platform-contracts';
import { describe, expect, it } from 'vitest';

import type { EngineRunContract } from '../../packages/core/src/run-contract/index.js';
import { residencyGuard } from '../../packages/core/src/interceptors/residency-guard/index.js';

type Policy = EngineRunContract['model_policy'];

const LOCAL = 'qwen2.5-coder:32b';
const TYPES: ReadonlyMap<string, ProviderType> = new Map<string, ProviderType>([
  [LOCAL, 'self_hosted'],
  ['claude-sonnet-5-5', 'api'],
]);

const ANY: Policy = { kind: 'any', prefixes: [] };
const LOCAL_ONLY: Policy = { kind: 'local_only', prefixes: [] };
const prefixes = (...list: string[]): Policy => ({ kind: 'allowed_prefixes', prefixes: list });

function decide(policy: Policy, model: string | null, allowed: readonly string[] = [model ?? '']) {
  return residencyGuard({
    hook: 'pre_llm',
    model,
    texts: ['the prompt'],
    contract: { model_policy: policy, allowed_models: [...allowed] },
    providerTypes: TYPES,
  });
}

const ALLOW = { decision: 'allow' };
const DENY = { decision: 'deny', reason: 'model_not_allowed' };

describe('the cases of guard.rs', () => {
  it('any allows every model of the contract', () => {
    expect(decide(ANY, 'claude-sonnet-5-5')).toEqual(ALLOW);
  });

  it('a prefix allows only the models that start with it, in the same case', () => {
    const jp = prefixes('jp.');
    expect(decide(jp, 'jp.anthropic.claude-opus-5-5')).toEqual(ALLOW);
    for (const model of [
      'claude-sonnet-5-5',
      'global.anthropic.claude-sonnet-5-5',
      'anthropic.claude-haiku-5-5',
      'JP.anthropic.claude-opus-5-5',
      '',
    ]) {
      expect(decide(jp, model), model).toEqual(DENY);
    }
  });

  it('several prefixes: one of them is enough', () => {
    const policy = prefixes('eu.', 'us.');
    expect(decide(policy, 'eu.anthropic.claude-sonnet-5-5')).toEqual(ALLOW);
    expect(decide(policy, 'us.anthropic.claude-sonnet-5-5')).toEqual(ALLOW);
    expect(decide(policy, 'apac.anthropic.claude-sonnet-5-5')).toEqual(DENY);
  });

  it('a fallback outside the region refuses the call, whatever model it names', () => {
    const chain = ['eu.anthropic.claude-haiku-5-5', 'global.anthropic.claude-opus-5-5'];
    expect(decide(prefixes('eu.'), chain[0]!, chain)).toEqual(DENY);
  });

  it('local_only allows a self-hosted model and refuses a cloud one', () => {
    expect(decide(LOCAL_ONLY, LOCAL)).toEqual(ALLOW);
    expect(decide(LOCAL_ONLY, 'claude-sonnet-5-5')).toEqual(DENY);
  });

  it('local_only refuses a fallback list with any cloud member', () => {
    expect(decide(LOCAL_ONLY, LOCAL, [LOCAL, 'claude-sonnet-5-5'])).toEqual(DENY);
  });
});

describe('the contract', () => {
  it('a model that is not in allowed_models is refused under every policy', () => {
    expect(decide(ANY, 'claude-sonnet-5-5', [LOCAL])).toEqual(DENY);
    expect(decide(LOCAL_ONLY, LOCAL, ['other'])).toEqual(DENY);
    expect(decide(prefixes('jp.'), 'jp.a', ['jp.b'])).toEqual(DENY);
  });

  it('a call without a model is refused', () => {
    expect(decide(ANY, null, ['claude-sonnet-5-5'])).toEqual(DENY);
  });

  it('local_only refuses a model whose provider type is not known', () => {
    expect(decide(LOCAL_ONLY, 'new-model')).toEqual(DENY);
  });
});
