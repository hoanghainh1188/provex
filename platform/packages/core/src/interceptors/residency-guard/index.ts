// The residency guard (issue #122, design/ADR-C08 D5), from `guard.rs` of the engine: a prompt goes only
// to models the `model_policy` of the contract allows.
//
// This folder is what the hash of the interceptor covers. After a change: a new version and hash in
// `registry.ts` and `interceptors.lock.json` (a test says which hash).
import type { InterceptorCall, InterceptorDecision } from '../types.js';

function isAllowed(model: string, call: InterceptorCall): boolean {
  const policy = call.contract.model_policy;
  switch (policy.kind) {
    case 'any':
      return true;
    case 'allowed_prefixes':
      return policy.prefixes.some((prefix) => model.startsWith(prefix));
    case 'local_only':
      return call.providerTypes.get(model) === 'self_hosted';
    default:
      return false;
  }
}

export function residencyGuard(call: InterceptorCall): InterceptorDecision {
  const { allowed_models: allowed } = call.contract;
  // The key of the run reaches every model of `allowed_models` through the `fallbacks` of a request,
  // and the gateway does not show which one: so each of them has to be allowed, not only this one.
  const ok =
    call.model !== null &&
    allowed.includes(call.model) &&
    allowed.every((model) => isAllowed(model, call));
  return ok ? { decision: 'allow' } : { decision: 'deny', reason: 'model_not_allowed' };
}
