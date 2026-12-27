// Validates every fixture against the schemas and the code-level invariants (README section 4).
// fixtures/valid/*   must pass both.
// fixtures/invalid/* must fail; the file names its expected failure in "_expect" (stripped before
// the check), e.g. "schema" or "I3".
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';
import canonicalize from 'canonicalize';

const root = new URL('..', import.meta.url).pathname;
const load = (p) => JSON.parse(readFileSync(join(root, p), 'utf8'));

const ajv = new Ajv2020({ strict: true, allErrors: true, discriminator: true });
ajv.addSchema(load('schema/common.schema.json'));
ajv.addSchema(load('schema/run-contract.v6.schema.json'));
ajv.addSchema(load('schema/run-event.v1.schema.json'));
const validators = {
  contract: ajv.getSchema('https://provex.dev/schema/run-contract.v6.schema.json'),
  envelope: ajv.getSchema('https://provex.dev/schema/run-contract.v6.schema.json#/$defs/envelope'),
  event: ajv.getSchema('https://provex.dev/schema/run-event.v1.schema.json'),
};

const sha256 = (s) => createHash('sha256').update(s, 'utf8').digest('hex');
const sorted = (xs, key = (x) => x) => xs.every((x, i) => i === 0 || key(xs[i - 1]) < key(x));
const HOOK_ORDER = ['pre_llm', 'during_llm', 'post_llm', 'pre_tool', 'post_tool'];
const ACTIONS = ['deploy', 'merge', 'open_pr', 'post_comment', 'push_branch'];

/** Code-level invariants of a Run Contract. Returns the first broken invariant code, or null. */
export function contractInvariants(c) {
  // I1 sets are sorted and unique (canonical bytes depend on it)
  if (![c.allowed_tools, c.allowed_models, c.egress_allowlist].every((xs) => sorted(xs))) return 'I1';
  if (!c.tool_grants.every((g) => sorted(g.permissions) && sorted(g.backing_services))) return 'I1';
  // I2 keyed lists sorted by key
  const fc = c.agent.fingerprint_components;
  if (!sorted(c.tool_grants, (g) => g.tool_key)) return 'I2';
  if (!sorted(fc.skills, (s) => s.skill_key) || !sorted(fc.tools, (t) => t.tool_key)) return 'I2';
  if (c.knowledge && !sorted(c.knowledge.collections, (k) => k.collection_id)) return 'I2';
  if (!sorted(c.governance.action_modes, (a) => a.action)) return 'I2';
  if (!sorted(c.interceptors, (i) => `${HOOK_ORDER.indexOf(i.hook)}:${String(i.order).padStart(3, '0')}`)) return 'I2';
  // I3 fingerprint = sha256(JCS(fingerprint_components))
  if (sha256(canonicalize(fc)) !== c.agent.fingerprint) return 'I3';
  // I4 every register tool has exactly one grant, every grant is allowed, and is in the fingerprint
  const reg = c.allowed_tools.filter((t) => t.startsWith('tool:')).map((t) => t.slice(5));
  const granted = c.tool_grants.map((g) => g.tool_key);
  if (reg.join() !== granted.join()) return 'I4';
  const fpTools = new Map(fc.tools.map((t) => [t.tool_key, t]));
  if (!c.tool_grants.every((g) => fpTools.get(g.tool_key)?.image_digest === g.image_digest)) return 'I4';
  // I5 knowledge is set iff a granted tool has search_knowledge
  const searches = c.tool_grants.some((g) => g.permissions.includes('search_knowledge'));
  if (searches !== (c.knowledge !== null)) return 'I5';
  // I6 action_modes lists every action once
  if (c.governance.action_modes.map((a) => a.action).join() !== ACTIONS.join()) return 'I6';
  // I7 prod: merge and deploy never auto
  const mode = (a) => c.governance.action_modes.find((m) => m.action === a).mode;
  if (c.governance.environment === 'prod' && ['merge', 'deploy'].some((a) => mode(a) === 'auto')) return 'I7';
  // I8 fail_open only off prod (the trust-tier half is checked by the control plane at issue time)
  if (c.governance.environment === 'prod' && c.interceptors.some((i) => i.on_failure === 'fail_open')) return 'I8';
  // I9 the pinned model is allowed
  if (!c.allowed_models.includes(fc.model_ref)) return 'I9';
  // I10 model_policy agrees with allowed_models
  if (c.model_policy.kind === 'allowed_prefixes'
    && !c.allowed_models.every((m) => c.model_policy.prefixes.some((p) => m.startsWith(p)))) return 'I10';
  // I11 restricted data never leaves local models
  if (c.governance.data_class === 'restricted' && c.model_policy.kind !== 'local_only') return 'I11';
  // I12 validity window: after issue, at most 24 h
  const life = Date.parse(c.expires_at) - Date.parse(c.issued_at);
  if (!(life > 0 && life <= 24 * 3600 * 1000)) return 'I12';
  return null;
}

let failed = 0;
const report = (ok, file, msg) => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${file}${msg ? `  (${msg})` : ''}`);
};

for (const dir of ['valid', 'invalid']) {
  for (const name of readdirSync(join(root, 'fixtures', dir)).sort()) {
    const raw = load(`fixtures/${dir}/${name}`);
    const expect = raw._expect;
    delete raw._expect;
    const kind = name.startsWith('event') ? 'event' : name.startsWith('envelope') ? 'envelope' : 'contract';
    const v = validators[kind];
    const shapeOk = v(raw);
    let got = shapeOk ? null : 'schema';
    if (shapeOk && kind !== 'event') got = contractInvariants(kind === 'envelope' ? raw.contract : raw);
    if (dir === 'valid') report(got === null, `valid/${name}`, got && (got === 'schema' ? ajv.errorsText(v.errors) : got));
    else report(got === expect, `invalid/${name}`, `expected ${expect}, got ${got ?? 'pass'}`);
  }
}
process.exit(failed ? 1 : 0);
