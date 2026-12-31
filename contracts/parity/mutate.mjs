// Seeded random documents for the parity test: valid fixtures with a few changes each. The same
// seed always gives the same documents. The changes favour values that pass the schema, because
// the invariants are where the two implementations are written by hand.
import { createHash } from 'node:crypto';
import canonicalize from 'canonicalize';

/** The mulberry32 generator: `below(n)` is a whole number from 0 to n - 1. */
export function randomSource(seed) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  };
  const below = (n) => next() % n;
  return { below, pick: (xs) => xs[below(xs.length)], chance: (percent) => below(100) < percent };
}

const DAY_MS = 24 * 3600 * 1000;
const TOOL_KEYS = ['docs', 'knowledge', 'zebra', 'a1', 'a-b'];
const MODELS = ['jp.anthropic.claude-haiku-5-5', 'jp.anthropic.claude-sonnet-5-5', 'local/qwen', 'JP.x', 'jp', 'a'];
const TIMES = [
  '2026-12-27T08:00:00.000Z', '2026-12-27T08:00:00.001Z', '2026-12-28T08:00:00.000Z', '2026-12-28T08:00:00.001Z',
  '2026-02-28T23:59:59.999Z', '2026-02-29T00:00:00.000Z', '2028-02-29T00:00:00.000Z', '2026-04-31T00:00:00.000Z',
  '2026-12-27T24:00:00.000Z', '2026-12-27T23:59:60.000Z', '2026-13-01T00:00:00.000Z', '0000-01-01T00:00:00.000Z',
  '9999-12-31T23:59:59.999Z',
];
const HOSTILE = [null, true, 0, -1, 1, 6, 2.5, 1e21, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER + 1, '', ' ', 'x',
  'tool:', '..', 'é', '\u{1f600}', '\u2028', 'a\n', '0', '0.0', '1.0000000', [], {}, [[]], ['a', 'a']];

/** Changes that keep the shape of a Run Contract, so most of them reach the invariants. */
const CONTRACT_CHANGES = [
  (c, r) => { c.allowed_tools = subset(r, ['edit_file', 'read_file', 'Read', 'tool:', ...TOOL_KEYS.map((k) => `tool:${k}`)]); },
  (c, r) => {
    c.allowed_models = subset(r, MODELS);
    // Else most of these would stop at I9, before the rules on models that follow it.
    if (r.chance(80)) c.agent.fingerprint_components.model_ref = r.pick(c.allowed_models);
  },
  (c, r) => { c.egress_allowlist = subset(r, ['api.github.com', 'litellm:4000', 'a-b.c', 'a.c', '1.1.1.1']); },
  (c, r) => {
    c.governance.environment = r.pick(['dev', 'staging', 'prod', 'prod']);
    const delivery = r.pick(['merge', 'deploy']);
    const entry = c.governance.action_modes.find(({ action }) => action === delivery);
    if (entry) Object.assign(entry, { mode: r.pick(['auto', 'hitl']), block_window_min: null });
  },
  (c, r) => { c.governance.data_class = r.pick(['public', 'internal', 'confidential', 'restricted']); },
  (c, r) => {
    const mode = r.pick(['auto', 'hotl', 'hitl', 'dual', 'forbidden']);
    const entry = r.pick(c.governance.action_modes);
    Object.assign(entry, { mode, block_window_min: mode === 'hotl' ? 5 : null });
  },
  (c, r) => { if (r.chance(30)) c.governance.action_modes = shuffled(r, c.governance.action_modes); },
  (c, r) => { c.model_policy = r.pick([
    { kind: 'local_only', prefixes: [] }, { kind: 'any', prefixes: [] },
    { kind: 'allowed_prefixes', prefixes: ['jp.'] }, { kind: 'allowed_prefixes', prefixes: ['a', 'jp'] },
  ]); },
  (c, r) => { c.agent.fingerprint_components.model_ref = r.pick(MODELS); },
  (c, r) => { c[r.pick(['issued_at', 'expires_at'])] = r.pick(TIMES); },
  // Both sides of the shortest and the longest life that I12 allows.
  (c, r) => {
    const life = r.pick([-1, 0, 1, DAY_MS - 1, DAY_MS, DAY_MS + 1]);
    Object.assign(c, { issued_at: '2026-12-27T08:00:00.000Z', expires_at: new Date(Date.UTC(2026, 11, 27, 8) + life).toISOString() });
  },
  (c, r) => { if (r.chance(30)) c.interceptors = shuffled(r, c.interceptors); },
  (c, r) => { if (c.interceptors.length) Object.assign(r.pick(c.interceptors), { order: r.pick([0, 9, 10, 99, 100, 999]) }); },
  (c, r) => { if (c.interceptors.length) r.pick(c.interceptors).hook = r.pick(['pre_llm', 'during_llm', 'post_llm', 'pre_tool', 'post_tool']); },
  (c, r) => {
    if (c.interceptors.length) r.pick(c.interceptors).on_failure = r.pick(['fail_open', 'fail_closed']);
    if (r.chance(50)) c.governance.environment = 'prod';
  },
  (c, r) => { if (c.tool_grants.length) r.pick(c.tool_grants).permissions = subset(r, ['read_code', 'read_documents', 'search_knowledge']); },
  (c, r) => { if (c.tool_grants.length) r.pick(c.tool_grants).backing_services = subset(r, ['postgres:5432', 'redis:6379', 'redis:80']); },
  (c, r) => { c.knowledge = r.chance(50) ? null : { collections: c.knowledge?.collections ?? [], max_results: 3 }; },
  registerTools,
];

/** The same for the Engine API: its rules A1 to A3, and the conditions of its schema. */
const API_CHANGES = {
  start_request: [
    (d, r) => { d.public_keys = subset(r, [1, 2, 9, 10, 999999999]).map((version) => ({ ...d.public_keys[0], version })); },
    (d, r) => { d.envelope = r.pick(['x', '{}', '\u2028', '\u{1f600}']); },
    (d, r) => { d.task.plan = r.pick([null, d.task.spec]); },
  ],
  poll_response: [
    (d, r) => { d.state = r.pick(['running', 'running', 'stopping', 'finished']); },
    (d, r) => { if (r.chance(30)) d.step = null; },
    (d, r) => {
      const first = r.pick([1, 9, Number.MAX_SAFE_INTEGER - 2]);
      const [event] = d.events;
      if (event) d.events = [0, 1, r.pick([1, 2, 2, 2, 3])].map((i) => ({ ...event, seq: first + i }));
    },
    (d, r) => { if (d.step) d.step.env = subset(r, ['A', 'A_B', 'Z', '_', 'a', 'a1']).map((name) => ({ name, value: r.pick(['', 'é', 'a\n']) })); },
    (d, r) => { if (d.step) d.step.caches = subset(r, ['cargo', 'cargo-git', 'go', 'npm']); },
    (d, r) => { if (d.step) Object.assign(d.step, { kind: r.pick(['check', 'fetch']), tree: r.pick(['work', 'base']) }); },
  ],
  step_result: [
    (d, r) => { Object.assign(d, { ended: r.pick(['exited', 'timed_out', 'refused']), exit_code: r.pick([null, 0, 137, 255, 256]) }); },
    (d, r) => { d.output = r.pick(['', '\u0000', '\u001b[0m', '\ufffd', '\u{1f600}', '\ud83d', '\ude00x', '\\ud83d']); },
  ],
  run_result: [
    (d, r) => { Object.assign(d, { outcome: r.pick(['succeeded', 'failed', 'stopped']), reason: r.pick([null, 'budget', 'a b']) }); },
  ],
};

/** Never empty: most lists of a contract need an entry. */
const subset = (r, xs) => {
  const chosen = xs.filter(() => r.chance(40));
  if (chosen.length === 0) chosen.push(r.pick(xs));
  return r.chance(90) ? chosen.sort() : shuffled(r, chosen);
};

const shuffled = (r, xs) => xs.map((x) => [r.below(1000), x]).sort(([a], [b]) => a - b).map(([, x]) => x);

/** Tools, grants and fingerprint that agree, apart from a digest now and then. */
function registerTools(c, r) {
  const keys = subset(r, TOOL_KEYS);
  const digest = () => `sha256:${r.pick(['a', 'b', 'c', 'd', 'e']).repeat(64)}`;
  const digests = keys.map(digest);
  c.agent.fingerprint_components.tools = keys.map((tool_key, i) => ({ tool_key, tool_version: '1.0.0', image_digest: digests[i] }));
  c.tool_grants = keys.map((tool_key, i) => ({
    tool_key, tool_version: '1.0.0', transport: 'http',
    image_digest: r.chance(90) ? digests[i] : digest(),
    permissions: [r.pick(['read_code', 'search_knowledge'])],
    call_rules_sha256: 'f'.repeat(64), backing_services: [], max_calls: 1,
  }));
  c.allowed_tools = ['read_file', ...keys.map((key) => `tool:${key}`)];
}

/** Every place of the document that holds a value, as [holder, key]. */
const places = (value) => (value !== null && typeof value === 'object'
  ? Object.keys(value).flatMap((key) => [[value, key], ...places(value[key])]) : []);

/** Changes that know nothing about the schema. */
const BLIND_CHANGES = [
  ([holder, key], r) => { holder[key] = r.pick(HOSTILE); },
  ([holder, key]) => { if (Array.isArray(holder)) holder.splice(key, 1); else delete holder[key]; },
  ([holder, key]) => { if (Array.isArray(holder)) holder.push(holder[key]); else holder[`${key}_x`] = holder[key]; },
  ([holder, key]) => { if (typeof holder[key] === 'string') holder[key] += '\n'; },
  ([holder, key], r) => { if (typeof holder[key] === 'number') holder[key] += r.pick([-1, 1, 0.5, 1000]); },
];

function signAgain(c) {
  c.agent.fingerprint = createHash('sha256').update(canonicalize(c.agent.fingerprint_components), 'utf8').digest('hex');
}

const familyOf = (kind) => ({ event: 'event', contract: 'contract', envelope: 'contract' })[kind] ?? 'api';
const BLIND_PERCENT = { event: 80, api: 40, contract: 15 };

/** A changed copy of one of the bases, which are { kind, document }. */
export function randomDocument(r, bases) {
  const family = r.pick(['event', 'api', 'contract', 'contract', 'contract']);
  const { kind, document: base } = r.pick(bases.filter((b) => familyOf(b.kind) === family));
  const document = structuredClone(base);
  if (family === 'api') {
    const changes = API_CHANGES[kind] ?? [];
    for (let i = changes.length && 1 + r.below(3); i > 0; i--) r.pick(changes)(document, r);
  }
  if (family === 'contract') {
    const contract = kind === 'envelope' ? document.contract : document;
    for (let i = 1 + r.below(3); i > 0; i--) r.pick(CONTRACT_CHANGES)(contract, r);
    // Without this, almost every change to the agent would stop at I3.
    if (r.chance(90)) signAgain(contract);
  }
  if (r.chance(BLIND_PERCENT[family])) r.pick(BLIND_CHANGES)(r.pick(places(document)), r);
  return { kind, document };
}
