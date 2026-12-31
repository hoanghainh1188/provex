// The code-level invariants of a Run Contract (README section 4). The Rust side is
// engine/crates/provex-contract/src/invariants.rs; keep the order of the two tables the same.
import { createHash } from 'node:crypto';
import canonicalize from 'canonicalize';

const HOOK_ORDER = ['pre_llm', 'during_llm', 'post_llm', 'pre_tool', 'post_tool'];
const ACTIONS = ['deploy', 'merge', 'open_pr', 'post_comment', 'push_branch'];
const MAX_LIFE_MS = 24 * 3600 * 1000;

const sha256 = (s) => createHash('sha256').update(s, 'utf8').digest('hex');
/** Strictly ascending, so also unique. */
const sorted = (xs, key = (x) => x) => xs.every((x, i) => i === 0 || key(xs[i - 1]) < key(x));

/**
 * Milliseconds since the epoch, or null when the text names no real instant. Date.parse alone
 * reads February 30 as March 2 and accepts hour 24, which other languages refuse.
 */
export function parseTimestamp(text) {
  const ms = Date.parse(text);
  return !Number.isNaN(ms) && new Date(ms).toISOString() === text ? ms : null;
}

const hookAndOrder = (i) => `${HOOK_ORDER.indexOf(i.hook)}:${String(i.order).padStart(3, '0')}`;

function grantsMatchTools(c) {
  const registered = c.allowed_tools.filter((t) => t.startsWith('tool:')).map((t) => t.slice(5));
  // Compared one by one: a joined empty key ('tool:') looks the same as no key at all.
  if (registered.length !== c.tool_grants.length) return false;
  if (!registered.every((key, i) => key === c.tool_grants[i].tool_key)) return false;
  const digests = new Map(c.agent.fingerprint_components.tools.map((t) => [t.tool_key, t.image_digest]));
  return c.tool_grants.every((g) => digests.get(g.tool_key) === g.image_digest);
}

function isShortLived(c) {
  const issued = parseTimestamp(c.issued_at);
  const expires = parseTimestamp(c.expires_at);
  return issued !== null && expires !== null && expires > issued && expires - issued <= MAX_LIFE_MS;
}

/** [code, holds(contract)] in the order they are checked. */
export const INVARIANTS = [
  ['I1', (c) => [c.allowed_tools, c.allowed_models, c.egress_allowlist].every((xs) => sorted(xs))
    && c.tool_grants.every((g) => sorted(g.permissions) && sorted(g.backing_services))],
  ['I2', (c) => sorted(c.tool_grants, (g) => g.tool_key)
    && sorted(c.agent.fingerprint_components.skills, (s) => s.skill_key)
    && sorted(c.agent.fingerprint_components.tools, (t) => t.tool_key)
    && sorted(c.knowledge?.collections ?? [], (k) => k.collection_id)
    && sorted(c.governance.action_modes, (a) => a.action)
    && sorted(c.interceptors, hookAndOrder)],
  ['I3', (c) => sha256(canonicalize(c.agent.fingerprint_components)) === c.agent.fingerprint],
  ['I4', grantsMatchTools],
  ['I5', (c) => c.tool_grants.some((g) => g.permissions.includes('search_knowledge')) === (c.knowledge !== null)],
  ['I6', (c) => c.governance.action_modes.map((a) => a.action).sort().join() === ACTIONS.join()],
  ['I7', (c) => c.governance.environment !== 'prod'
    || !c.governance.action_modes.some((a) => ['merge', 'deploy'].includes(a.action) && a.mode === 'auto')],
  // The trust-tier half of I8 is checked by the control plane when it issues the contract.
  ['I8', (c) => c.governance.environment !== 'prod' || !c.interceptors.some((i) => i.on_failure === 'fail_open')],
  ['I9', (c) => c.allowed_models.includes(c.agent.fingerprint_components.model_ref)],
  ['I10', (c) => c.model_policy.kind !== 'allowed_prefixes'
    || c.allowed_models.every((m) => c.model_policy.prefixes.some((p) => m.startsWith(p)))],
  ['I11', (c) => c.governance.data_class !== 'restricted' || c.model_policy.kind === 'local_only'],
  ['I12', isShortLived],
];

/** The code of the first broken invariant, or null. The contract must already pass the schema. */
export const contractInvariants = (contract) => INVARIANTS.find(([, holds]) => !holds(contract))?.[0] ?? null;

const keyedListsAreSorted = (step) => step === null || (sorted(step.env, (e) => e.name) && sorted(step.caches));

/** The rules of the Engine API (README section 7), per body, in the order they are checked. */
const API_INVARIANTS = {
  start_request: [['A2', (d) => sorted(d.public_keys, (k) => k.version)]],
  poll_response: [
    ['A1', (d) => d.events.every((e, i) => i === 0 || e.seq === d.events[i - 1].seq + 1)],
    ['A2', (d) => keyedListsAreSorted(d.step)],
    ['A3', (d) => d.step === null || d.state === 'running'],
  ],
};

/** The code of the first rule that the body breaks, or null. The body must have passed the schema. */
export function engineApiInvariants(name, body) {
  return (API_INVARIANTS[name] ?? []).find(([, holds]) => !holds(body))?.[0] ?? null;
}
