// What an interceptor is (issue #122, design/ADR-C08 D1, D3). An interceptor is a function without I/O:
// it gets one model call and the contract of its run, and says allow, modify or deny.
import type { RunEvent } from '@provex/contracts';
import type { ProviderType } from '@provex/platform-contracts';

import type { EngineRunContract } from '../run-contract/canonical.js';

/** One entry of the chain in a Run Contract v6. */
export type ChainEntry = EngineRunContract['interceptors'][number];

/** The hooks of the Model Gateway. The hooks of tools belong to the Tool Gateway (M2). */
export const LLM_HOOKS = ['pre_llm', 'during_llm', 'post_llm'] as const;
export type LlmHook = (typeof LLM_HOOKS)[number];

export interface InterceptorCall {
  readonly hook: LlmHook;
  /** The name in the gateway for `pre_llm` and `during_llm`; the provider's name for `post_llm`. */
  readonly model: string | null;
  /** The prompt, or for `post_llm` the answer. */
  readonly texts: readonly string[];
  readonly contract: Pick<EngineRunContract, 'model_policy' | 'allowed_models'>;
  /** By gateway name. A model that is missing here has an unknown type. */
  readonly providerTypes: ReadonlyMap<string, ProviderType>;
}

export type InterceptorDecision =
  | { readonly decision: 'allow' }
  /** At `pre_llm` only. As many texts as the call has, in the same order. */
  | { readonly decision: 'modify'; readonly texts: readonly string[] }
  /** `reason` is a code: the agent reads it, and it goes into the Run Event. */
  | { readonly decision: 'deny'; readonly reason: string };

export type InterceptorRun = (
  call: InterceptorCall,
) => InterceptorDecision | Promise<InterceptorDecision>;

export interface Interceptor {
  readonly entry: ChainEntry;
  readonly run: InterceptorRun;
}

type EventBody<T> = T extends RunEvent ? Pick<T, 'type' | 'payload'> : never;

/** The body of a Run Event of the source `interceptor`: codes, versions and times, never content. */
export type InterceptorEvent = EventBody<
  Extract<RunEvent, { type: 'interceptor_decided' | 'interceptor_failed' }>
>;

export type GatewayDecision =
  | { readonly outcome: 'allow' }
  | { readonly outcome: 'modify'; readonly texts: readonly string[] }
  | { readonly outcome: 'deny'; readonly reason: string };

/** The codes the platform itself gives the agent, besides those of an interceptor (ADR-C08 D3). */
export const INTERCEPTOR_FAILED = 'interceptor_failed';
export const CHAIN_MISMATCH = 'interceptor_chain_mismatch';
export const RUN_NOT_ACTIVE = 'run_not_active';
