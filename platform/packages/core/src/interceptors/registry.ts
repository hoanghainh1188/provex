// The interceptors of the platform (issue #122, design/ADR-C08 D4, D7). One list for the three that must
// agree: the function that issues a contract, the runner and the Interceptor Service.
import { residencyGuard } from './residency-guard/index.js';
import type { ChainEntry, Interceptor } from './types.js';

/**
 * The policy floor: every Run Contract v6 has all of them, and no project can remove one. `sha256`
 * is the hash of the files in the interceptor's folder. A changed hash needs a new version in
 * `interceptors.lock.json`; runs issued with the old one are refused, so raise it when none runs.
 */
export const BUILT_IN_INTERCEPTORS: readonly Interceptor[] = [
  {
    entry: {
      interceptor_key: 'residency-guard',
      interceptor_version: '1.0.0',
      sha256: 'e452cd69f6005398befa463de6f5e2b6d417bdb8e30fb81541fcddf4aaadfdd3',
      hook: 'pre_llm',
      order: 0,
      on_failure: 'fail_closed',
      timeout_ms: 200,
    },
    run: residencyGuard,
  },
];

/** The chain of a contract, new on every call. */
export function builtInChain(): ChainEntry[] {
  return BUILT_IN_INTERCEPTORS.map(({ entry }) => ({ ...entry }));
}

const FIELDS = [
  'interceptor_key',
  'interceptor_version',
  'sha256',
  'hook',
  'order',
  'on_failure',
  'timeout_ms',
] as const satisfies readonly (keyof ChainEntry)[];

/** Exactly the same interceptor, run in the same way. */
export function sameEntry(a: ChainEntry, b: ChainEntry): boolean {
  return FIELDS.every((field) => a[field] === b[field]);
}

/**
 * The interceptors a chain names, or undefined when it may not run: an entry is not exactly one of
 * `known`, or a built-in is missing.
 */
export function resolveChain(
  known: readonly Interceptor[],
  chain: readonly ChainEntry[],
): readonly Interceptor[] | undefined {
  const complete = BUILT_IN_INTERCEPTORS.every(({ entry }) =>
    chain.some((wanted) => sameEntry(wanted, entry)),
  );
  if (!complete) return undefined;
  const found = chain.map((wanted) => known.find(({ entry }) => sameEntry(wanted, entry)));
  return found.every((one) => one !== undefined) ? found : undefined;
}
