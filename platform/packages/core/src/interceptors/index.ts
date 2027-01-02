// Interceptors of the Model Gateway: what they are, the built-in ones and how a chain runs (issue #122,
// design/ADR-C08). No I/O here: the Interceptor Service (`apps/interceptor`) has it.
export { runChain, type ChainResult } from './chain.js';
export { BUILT_IN_INTERCEPTORS, builtInChain, resolveChain, sameEntry } from './registry.js';
export {
  CHAIN_MISMATCH,
  INTERCEPTOR_FAILED,
  LLM_HOOKS,
  RUN_NOT_ACTIVE,
  type ChainEntry,
  type GatewayDecision,
  type Interceptor,
  type InterceptorCall,
  type InterceptorDecision,
  type InterceptorEvent,
  type InterceptorRun,
  type LlmHook,
} from './types.js';
