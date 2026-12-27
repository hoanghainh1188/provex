import { writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import canonicalize from 'canonicalize';
const out = process.argv[2];
const h = (s) => createHash('sha256').update(s).digest('hex');
const D = (s) => 'sha256:' + h(s);
const fc = {
  runtime_image_digest: D('engine-image'),
  model_ref: 'jp.anthropic.claude-sonnet-5-5',
  instructions_sha256: h('instructions'),
  root_instructions_sha256: null,
  skills: [
    { skill_key: 'rust-review', skill_version: '1.2.0', sha256: h('skill-rr') },
    { skill_key: 'ts-style', skill_version: '0.4.1', sha256: h('skill-ts') },
  ],
  tools: [{ tool_key: 'knowledge', tool_version: '1.0.0', image_digest: D('tool-knowledge') }],
};
const modes = (env) => [
  { action: 'deploy', mode: env === 'prod' ? 'dual' : 'hitl', block_window_min: null },
  { action: 'merge', mode: 'hitl', block_window_min: null },
  { action: 'open_pr', mode: 'auto', block_window_min: null },
  { action: 'post_comment', mode: 'hotl', block_window_min: 30 },
  { action: 'push_branch', mode: 'auto', block_window_min: null },
];
const base = {
  schema_version: 6,
  run_id: '0b9d4f8e-1c2a-4b7e-9f10-2a3b4c5d6e7f',
  intent_id: '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f',
  tenant_id: '2d3e4f5a-6b7c-4d8e-9f0a-1b2c3d4e5f60',
  project_id: '3e4f5a6b-7c8d-4e9f-8a0b-1c2d3e4f5a6b',
  correlation_id: '4f5a6b7c-8d9e-4f0a-9b1c-2d3e4f5a6b7c',
  repo: 'hoanghainh1188/provex',
  base_sha: 'a'.repeat(40),
  branch: 'agent/INT-2026-0001',
  repo_path: '',
  plan_id: '5a6b7c8d-9e0f-4a1b-8c2d-3e4f5a6b7c8d',
  plan_sha256: h('plan'),
  planned_files: ['contracts/schema/*.json', 'engine/crates/provex-contract/src/lib.rs'],
  agent: {
    agent_id: '6b7c8d9e-0f1a-4b2c-9d3e-4f5a6b7c8d9e', agent_version: '0.1.0',
    adapter: 'provex-engine', trust_tier: 'first_party',
    fingerprint: h(canonicalize(fc)), fingerprint_components: fc,
  },
  allowed_tools: ['edit_file', 'read_file', 'run_tests', 'tool:knowledge'],
  tool_grants: [{
    tool_key: 'knowledge', tool_version: '1.0.0', transport: 'http', image_digest: D('tool-knowledge'),
    permissions: ['search_knowledge'], call_rules_sha256: h('rules'), backing_services: ['postgres:5432'], max_calls: 40,
  }],
  interceptors: [
    { interceptor_key: 'pii-redact', interceptor_version: '1.0.0', sha256: h('pii'), hook: 'pre_llm', order: 10, on_failure: 'fail_closed', timeout_ms: 300 },
    { interceptor_key: 'secret-scan', interceptor_version: '1.1.0', sha256: h('sec'), hook: 'post_llm', order: 10, on_failure: 'fail_closed', timeout_ms: 300 },
    { interceptor_key: 'tool-authz', interceptor_version: '1.0.0', sha256: h('authz'), hook: 'pre_tool', order: 0, on_failure: 'fail_closed', timeout_ms: 100 },
  ],
  memory: { reason: 'disabled', version: null, set_sha256: null },
  knowledge: { collections: [{ collection_id: '7c8d9e0f-1a2b-4c3d-8e4f-5a6b7c8d9e0f', index_version: 3, embedding_model: 'bge-m3' }], max_results: 8 },
  governance: { risk_tier: 'medium', environment: 'dev', data_class: 'internal', policy_sha256: h('policy'), action_modes: modes('dev') },
  model_policy: { kind: 'allowed_prefixes', prefixes: ['jp.'] },
  allowed_models: ['jp.anthropic.claude-haiku-5-5', 'jp.anthropic.claude-sonnet-5-5'],
  max_budget_usd: '2.5', max_iterations: 60, max_duration_min: 45, loop_threshold: 5,
  egress_allowlist: ['api.github.com', 'litellm:4000'],
  issued_at: '2026-12-27T08:00:00.000Z', expires_at: '2026-12-27T10:00:00.000Z',
};
const clone = () => structuredClone(base);
const w = (p, o) => writeFileSync(`${out}/${p}`, JSON.stringify(o, null, 2) + '\n');

w('valid/contract-dev-knowledge.json', base);
{ const c = clone(); c.governance = { ...c.governance, environment: 'prod', risk_tier: 'high', action_modes: modes('prod') };
  c.knowledge = null; c.allowed_tools = ['read_file']; c.tool_grants = []; c.agent.fingerprint_components.tools = [];
  c.agent.fingerprint = h(canonicalize(c.agent.fingerprint_components)); w('valid/contract-prod-no-tools.json', c); }
// 9 comes before 10: the order is a number, not text.
{ const c = clone(); const [first] = c.interceptors;
  c.interceptors.splice(0, 1, { ...first, order: 9 }, { ...first, interceptor_key: 'prompt-guard', order: 10 });
  w('valid/contract-interceptor-order.json', c); }
w('valid/envelope.json', { contract: base, signature: 'vault:v3:QUJDREVGR0hJSktMTU5PUA==' });

const bad = (name, expect, f) => { const c = clone(); f(c); c._expect = expect; w(`invalid/${name}`, c); };
bad('contract-v5-schema.json', 'schema', (c) => { c.schema_version = 5; });
bad('contract-autonomy-level.json', 'schema', (c) => { c.autonomy_level = 'L2'; });
bad('contract-float-budget.json', 'schema', (c) => { c.max_budget_usd = 2.5; });
bad('contract-hotl-no-window.json', 'schema', (c) => { c.governance.action_modes[3].block_window_min = null; });
bad('contract-unsorted-tools.json', 'I1', (c) => { c.allowed_tools = ['read_file', 'edit_file', 'run_tests', 'tool:knowledge']; });
bad('contract-fingerprint-mismatch.json', 'I3', (c) => { c.agent.fingerprint_components.model_ref = 'jp.anthropic.claude-haiku-5-5'; });
bad('contract-grant-without-tool.json', 'I4', (c) => { c.allowed_tools = ['edit_file', 'read_file', 'run_tests']; });
bad('contract-knowledge-without-grant.json', 'I5', (c) => { c.tool_grants[0].permissions = ['read_documents']; });
bad('contract-prod-auto-merge.json', 'I7', (c) => { c.governance.environment = 'prod'; c.governance.action_modes[1].mode = 'auto'; });
bad('contract-prod-fail-open.json', 'I8', (c) => { c.governance.environment = 'prod'; c.governance.action_modes[0].mode = 'dual'; c.interceptors[0].on_failure = 'fail_open'; });
bad('contract-model-outside-prefix.json', 'I10', (c) => { c.allowed_models = ['anthropic.claude-sonnet-5-5', 'jp.anthropic.claude-sonnet-5-5']; });
bad('contract-restricted-cloud-model.json', 'I11', (c) => { c.governance.data_class = 'restricted'; });
bad('contract-expires-before-issue.json', 'I12', (c) => { c.expires_at = '2026-12-27T07:00:00.000Z'; });
bad('contract-expires-after-24h.json', 'I12', (c) => { c.expires_at = '2026-12-28T08:00:00.001Z'; });
// Date.parse reads February 30 as March 2, which would make this window look valid.
bad('contract-impossible-date.json', 'I12', (c) => { c.issued_at = '2026-03-02T00:00:00.000Z'; c.expires_at = '2026-02-30T10:00:00.000Z'; });
bad('contract-unsorted-interceptors.json', 'I2', (c) => { c.interceptors.reverse(); });
bad('contract-duplicate-action.json', 'I2', (c) => { c.governance.action_modes[1].action = 'deploy'; });
bad('contract-model-not-allowed.json', 'I9', (c) => {
  c.agent.fingerprint_components.model_ref = 'jp.anthropic.claude-opus-5-6';
  c.agent.fingerprint = h(canonicalize(c.agent.fingerprint_components));
});

// One case per clause of an invariant, so that neither side can lose a clause unnoticed.
bad('contract-unsorted-models.json', 'I1', (c) => { c.allowed_models.reverse(); });
bad('contract-unsorted-egress.json', 'I1', (c) => { c.egress_allowlist.reverse(); });
bad('contract-unsorted-permissions.json', 'I1', (c) => { c.tool_grants[0].permissions = ['search_knowledge', 'read_code']; });
bad('contract-unsorted-backing-services.json', 'I1', (c) => { c.tool_grants[0].backing_services = ['redis:6379', 'postgres:5432']; });
bad('contract-unsorted-grants.json', 'I2', (c) => { c.tool_grants.push({ ...c.tool_grants[0], tool_key: 'docs' }); });
bad('contract-unsorted-skills.json', 'I2', (c) => { c.agent.fingerprint_components.skills.reverse(); });
bad('contract-unsorted-fingerprint-tools.json', 'I2', (c) => {
  const { tools } = c.agent.fingerprint_components;
  tools.push({ ...tools[0], tool_key: 'docs' });
});
bad('contract-unsorted-collections.json', 'I2', (c) => {
  const { collections } = c.knowledge;
  collections.push({ ...collections[0], collection_id: base.run_id });
});
bad('contract-grant-digest-mismatch.json', 'I4', (c) => { c.tool_grants[0].image_digest = D('another-image'); });
bad('contract-tool-without-grant.json', 'I4', (c) => { c.allowed_tools.push('tool:zebra'); });
bad('contract-empty-tool-key.json', 'I4', (c) => { c.allowed_tools = ['read_file', 'tool:']; c.tool_grants = []; c.knowledge = null; });
bad('contract-grant-without-knowledge.json', 'I5', (c) => { c.knowledge = null; });
// A prefix counts at the start only, and in its exact case.
bad('contract-model-prefix-inside.json', 'I10', (c) => { c.allowed_models.push('us.jp.anthropic.claude-sonnet-5-5'); });
bad('contract-model-prefix-case.json', 'I10', (c) => { c.allowed_models.unshift('JP.anthropic.claude-sonnet-5-5'); });
bad('contract-prod-auto-deploy.json', 'I7', (c) => { c.governance.environment = 'prod'; c.governance.action_modes[0].mode = 'auto'; });
bad('contract-expires-at-issue.json', 'I12', (c) => { c.expires_at = c.issued_at; });

const ev = (seq, type, source, payload) => ({
  event_schema: 1, event_id: `8d9e0f1a-2b3c-4d4e-9f5a-${String(seq).padStart(12, '0')}`,
  run_id: base.run_id, tenant_id: base.tenant_id, correlation_id: base.correlation_id,
  seq, type, source, occurred_at: `2026-12-27T08:0${Math.min(seq, 9)}:00.000Z`, payload,
});
w('valid/event-contract-accepted.json', ev(1, 'contract_accepted', 'engine', { contract_sha256: h('c'), key_version: 3 }));
w('valid/event-model-called.json', ev(1, 'model_called', 'model_gateway', { model: 'jp.anthropic.claude-sonnet-5-5', input_tokens: 12000, cached_input_tokens: 9000, output_tokens: 800, cost_usd: '0.0213', duration_ms: 4100 }));
w('valid/event-interceptor-decided.json', ev(1, 'interceptor_decided', 'interceptor', { interceptor_key: 'tool-authz', interceptor_version: '1.0.0', hook: 'pre_tool', decision: 'deny', duration_ms: 3, reason: 'path_outside_repo_path' }));
w('valid/event-run-ended.json', ev(9, 'run_ended', 'engine', { status: 'succeeded' }));
const badEv = (name, e) => { e._expect = 'schema'; w(`invalid/${name}`, e); };
badEv('event-free-text.json', ev(2, 'agent_failed', 'engine', { reason: 'panic at src/main.rs line 42' }));
badEv('event-prompt-leak.json', ev(2, 'model_called', 'model_gateway', { model: 'x', input_tokens: 1, cached_input_tokens: 0, output_tokens: 1, cost_usd: '0.01', duration_ms: 1, prompt: 'secret' }));
badEv('event-wrong-source.json', ev(2, 'approval_decided', 'engine', { approval_id: base.plan_id, action: 'merge', decision: 'approved', approvals: 1 }));
badEv('event-unknown-type.json', ev(2, 'shell_output', 'engine', {}));
console.log('fixtures written');
