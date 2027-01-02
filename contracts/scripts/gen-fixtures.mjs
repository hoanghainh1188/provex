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
w('valid/event-run-ended.json', ev(9, 'run_ended', 'runner', { status: 'succeeded' }));
const gateStep = { step: 'repro_test', result: 'not_run', attempt: 2, duration_ms: 0 };
w('valid/event-gate-step-finished.json', ev(4, 'gate_step_finished', 'engine', gateStep));
w('valid/event-contract-rejected-egress.json', ev(1, 'contract_rejected', 'engine', { reason: 'egress_not_enforceable' }));
// ADR-C09 D2: the engine gives its own total at every end; the runner does not know it.
w('valid/event-agent-stopped-cost.json', ev(5, 'agent_stopped', 'engine', { reason: 'budget', method: 'graceful', cost_usd: '1.999999' }));
w('valid/event-agent-stopped-runner.json', ev(1, 'agent_stopped', 'runner', { reason: 'kill', method: 'forced' }));
w('valid/event-agent-failed-cost.json', ev(5, 'agent_failed', 'engine', { reason: 'gate_failed', cost_usd: '0.42' }));
const badEv = (name, e) => { e._expect = 'schema'; w(`invalid/${name}`, e); };
badEv('event-free-text.json', ev(2, 'agent_failed', 'engine', { reason: 'panic at src/main.rs line 42' }));
badEv('event-prompt-leak.json', ev(2, 'model_called', 'model_gateway', { model: 'x', input_tokens: 1, cached_input_tokens: 0, output_tokens: 1, cost_usd: '0.01', duration_ms: 1, prompt: 'secret' }));
badEv('event-wrong-source.json', ev(2, 'approval_decided', 'engine', { approval_id: base.plan_id, action: 'merge', decision: 'approved', approvals: 1 }));
badEv('event-unknown-type.json', ev(2, 'shell_output', 'engine', {}));
badEv('event-gate-step-wrong-source.json', ev(2, 'gate_step_finished', 'control', gateStep));
badEv('event-gate-step-unknown-step.json', ev(2, 'gate_step_finished', 'engine', { ...gateStep, step: 'deploy' }));
badEv('event-gate-step-unknown-result.json', ev(2, 'gate_step_finished', 'engine', { ...gateStep, result: 'skipped' }));
badEv('event-gate-step-attempt-zero.json', ev(2, 'gate_step_finished', 'engine', { ...gateStep, attempt: 0 }));
badEv('event-gate-step-detail.json', ev(2, 'gate_step_finished', 'engine', { ...gateStep, detail: 'src/main.rs:42' }));
badEv('event-agent-stopped-cost-number.json', ev(5, 'agent_stopped', 'engine', { reason: 'budget', method: 'graceful', cost_usd: 1.5 }));
badEv('event-agent-failed-cost-number.json', ev(5, 'agent_failed', 'engine', { reason: 'gate_failed', cost_usd: 0.42 }));
// What the platform says and the engine may not (ADR-C05 D6).
badEv('event-engine-gate-evaluated.json', ev(2, 'gate_evaluated', 'engine', { gate: 'G5', result: 'pass', policy_sha256: h('policy'), findings: 0 }));
badEv('event-engine-action-requested.json', ev(2, 'action_requested', 'engine', { action: 'open_pr', mode: 'auto' }));
badEv('event-engine-action-executed.json', ev(2, 'action_executed', 'engine', { action: 'open_pr', outcome: 'done' }));
badEv('event-engine-run-ended.json', ev(2, 'run_ended', 'engine', { status: 'succeeded' }));
badEv('event-pr-opened.json', ev(2, 'pr_opened', 'runner', { pr_number: 7, head_sha: 'b'.repeat(40) }));

// Engine API v1: one invalid case per rule, named after the $def it is checked with.
const event = (seq) => ({
  event_schema: 1, event_id: `8d9e0f1a-2b3c-4d4e-8f5a-6b7c8d9e0f${10 + seq}`, run_id: base.run_id, tenant_id: base.tenant_id,
  correlation_id: base.correlation_id, seq, type: 'contract_accepted', source: 'engine', occurred_at: '2026-12-27T08:01:00.000Z',
  payload: { contract_sha256: h('contract'), key_version: 3 },
});
const step = {
  step_id: 7, kind: 'check', image: D('step-rust'), argv: ['cargo', 'test', '--workspace', '--locked'],
  env: [{ name: 'CARGO_NET_OFFLINE', value: 'true' }, { name: 'DO_NOT_TRACK', value: '1' }],
  tree: 'work', folder: 'engine', caches: ['cargo-git', 'cargo-registry'], timeout_s: 1800,
};
const progress = { model_calls: 12, tool_calls: 30, gate_steps: 4 };
const key = (version) => ({ version, key: `${String(version).repeat(42)}A=` });
const block = (text) => ({ text, truncated: false });
const api = {
  start_request: {
    api_version: 1, run_id: base.run_id, tenant_id: base.tenant_id, correlation_id: base.correlation_id, envelope: canonicalize({ contract: base, signature: 'vault:v3:QUJDREVGR0hJSktMTU5PUA==' }),
    public_keys: [key(2), key(3)], virtual_key: 'sk-fixture-not-a-key', model_gateway: 'litellm:4000',
    task: { spec: block('The total is wrong when the cart is empty.'), plan: block('Task T1\nsummary: check the empty cart'), feedback: null },
  },
  poll_request: { api_version: 1, last_seq: 0 },
  poll_response: { api_version: 1, state: 'running', progress, events: [event(1), event(2)], step },
  step_result: { api_version: 1, step_id: 7, ended: 'exited', exit_code: 101, output: 'test cart ... FAILED\n\u001b[31merror\u001b[0m \ufffd\n', output_truncated: false },
  stop_request: { api_version: 1, reason: 'kill' },
  run_result: { api_version: 1, outcome: 'succeeded', reason: null, report: block('The sum started from undefined.') },
};
const good = (kind, name, f) => { const d = structuredClone(api[kind]); f(d); w(`valid/${kind}${name}.json`, d); };
const refused = (kind, name, expect, f) => { const d = structuredClone(api[kind]); f(d); d._expect = expect; w(`invalid/${kind}-${name}.json`, d); };
for (const kind of Object.keys(api)) good(kind, '', () => {});
good('poll_response', '-finished', (d) => { d.state = 'finished'; d.events = []; d.step = null; });
good('poll_response', '-fetch', (d) => { Object.assign(d.step, { kind: 'fetch', tree: 'base', folder: '', env: [], caches: [] }); });
good('step_result', '-timed-out', (d) => { d.ended = 'timed_out'; d.exit_code = null; d.output = ''; });
good('run_result', '-failed', (d) => { d.outcome = 'failed'; d.reason = 'gate_failed'; d.report = null; });

for (const kind of Object.keys(api)) refused(kind, 'other-version', 'schema', (d) => { d.api_version = 2; });
// A field that is missing, and one that is unknown, for each object. test/engine-api.test.mjs checks
// that every object is closed and requires all its fields.
const OBJECTS = [
  ['start_request', '', (d) => d, 'virtual_key'], ['start_request', 'key-', (d) => d.public_keys[0], 'version'],
  ['start_request', 'task-', (d) => d.task, 'plan'], ['start_request', 'text-', (d) => d.task.spec, 'truncated'],
  ['poll_request', '', (d) => d, 'last_seq'], ['poll_response', '', (d) => d, 'step'],
  ['poll_response', 'progress-', (d) => d.progress, 'gate_steps'], ['poll_response', 'step-', (d) => d.step, 'timeout_s'],
  ['poll_response', 'env-', (d) => d.step.env[0], 'value'], ['step_result', '', (d) => d, 'output_truncated'],
  ['stop_request', '', (d) => d, 'reason'], ['run_result', '', (d) => d, 'report'],
];
for (const [kind, prefix, at, field] of OBJECTS) {
  refused(kind, `${prefix}missing-field`, 'schema', (d) => { delete at(d)[field]; });
  refused(kind, `${prefix}unknown-field`, 'schema', (d) => { at(d).note = 'x'; });
}
for (const id of ['run_id', 'tenant_id', 'correlation_id']) refused('start_request', `bad-${id}`, 'schema', (d) => { d[id] = 'INT-2026-0001'; });
refused('start_request', 'empty-envelope', 'schema', (d) => { d.envelope = ''; });
refused('start_request', 'too-many-keys', 'schema', (d) => { d.public_keys = Array.from({ length: 21 }, (_, i) => key(1 + i % 9)).map((k, i) => ({ ...k, version: i + 1 })); });
refused('start_request', 'key-version-zero', 'schema', (d) => { d.public_keys[0].version = 0; });
refused('start_request', 'key-version-too-high', 'schema', (d) => { d.public_keys[1].version = 1000000000; });
refused('start_request', 'virtual-key-too-long', 'schema', (d) => { d.virtual_key = 'x'.repeat(513); });
refused('start_request', 'gateway-no-port', 'schema', (d) => { d.model_gateway = 'litellm'; });
refused('start_request', 'gateway-too-long', 'schema', (d) => { d.model_gateway = `${'a.'.repeat(128)}a:80`; });
refused('start_request', 'empty-text', 'schema', (d) => { d.task.spec.text = ''; });
for (const field of Object.keys(progress)) refused('poll_response', `negative-${field}`, 'schema', (d) => { d.progress[field] = -1; });
refused('poll_response', 'step-unknown-kind', 'schema', (d) => { d.step.kind = 'build'; });
refused('poll_response', 'step-unknown-tree', 'schema', (d) => { d.step.tree = 'change'; });
refused('poll_response', 'step-id-zero', 'schema', (d) => { d.step.step_id = 0; });
refused('poll_response', 'step-id-too-high', 'schema', (d) => { d.step.step_id = 1000000; });
refused('poll_response', 'step-too-many-args', 'schema', (d) => { d.step.argv = Array(257).fill('x'); });
refused('poll_response', 'step-arg-too-long', 'schema', (d) => { d.step.argv[1] = 'x'.repeat(4097); });
refused('poll_response', 'step-too-many-env', 'schema', (d) => { d.step.env = Array.from({ length: 65 }, (_, i) => ({ name: `V${100 + i}`, value: '' })); });
refused('poll_response', 'step-env-name', 'schema', (d) => { d.step.env[0].name = 'A=B'; });
refused('poll_response', 'step-env-nul', 'schema', (d) => { d.step.env[0].value = 'a\u0000b'; });
refused('poll_response', 'step-env-too-long', 'schema', (d) => { d.step.env[0].value = 'x'.repeat(4097); });
refused('poll_response', 'step-too-many-caches', 'schema', (d) => { d.step.caches = Array.from({ length: 9 }, (_, i) => `cache-${i}`); });
refused('poll_response', 'step-timeout-too-long', 'schema', (d) => { d.step.timeout_s = 86401; });
refused('step_result', 'unknown-end', 'schema', (d) => { d.ended = 'killed'; d.exit_code = null; });
refused('step_result', 'code-negative', 'schema', (d) => { d.exit_code = -1; });
refused('run_result', 'unknown-outcome', 'schema', (d) => { d.outcome = 'done'; d.reason = 'x'; });
refused('run_result', 'free-text-reason', 'schema', (d) => { d.outcome = 'failed'; d.reason = 'the tests failed'; });
refused('start_request', 'envelope-as-object', 'schema', (d) => { d.envelope = JSON.parse(d.envelope); });
refused('start_request', 'no-key', 'schema', (d) => { d.public_keys = []; });
refused('start_request', 'short-key', 'schema', (d) => { d.public_keys[0].key = 'AAAA'; });
refused('start_request', 'virtual-key-newline', 'schema', (d) => { d.virtual_key += '\n'; });
refused('start_request', 'gateway-url', 'schema', (d) => { d.model_gateway = 'http://litellm:4000/v1'; });
refused('start_request', 'unknown-source', 'schema', (d) => { d.task.issue = block('x'); });
refused('start_request', 'text-too-long', 'schema', (d) => { d.task.spec.text = 'x'.repeat(65537); });
refused('start_request', 'unsorted-keys', 'A2', (d) => { d.public_keys.reverse(); });
refused('start_request', 'repeated-key', 'A2', (d) => { d.public_keys[1].version = 2; });
refused('poll_request', 'negative-seq', 'schema', (d) => { d.last_seq = -1; });
refused('poll_request', 'too-large', 'size', (d) => { d.padding = 'x'.repeat(4096); });
refused('poll_response', 'unknown-state', 'schema', (d) => { d.state = 'paused'; });
refused('poll_response', 'bad-event', 'schema', (d) => { d.events[1].payload.note = 'free text'; });
refused('poll_response', 'too-many-events', 'schema', (d) => { d.events = Array.from({ length: 101 }, (_, i) => ({ ...event(1), seq: i + 1 })); });
refused('poll_response', 'seq-gap', 'A1', (d) => { d.events[1].seq = 3; });
refused('poll_response', 'seq-repeated', 'A1', (d) => { d.events[1].seq = 1; });
refused('poll_response', 'unsorted-env', 'A2', (d) => { d.step.env.reverse(); });
refused('poll_response', 'repeated-env', 'A2', (d) => { d.step.env[1].name = d.step.env[0].name; });
refused('poll_response', 'unsorted-caches', 'A2', (d) => { d.step.caches.reverse(); });
refused('poll_response', 'step-while-stopping', 'A3', (d) => { d.state = 'stopping'; });
refused('poll_response', 'step-when-finished', 'A3', (d) => { d.state = 'finished'; });
for (const field of ['stdin', 'mounts', 'network', 'user']) refused('poll_response', `step-${field}`, 'schema', (d) => { d.step[field] = 'x'; });
refused('poll_response', 'step-image-tag', 'schema', (d) => { d.step.image = 'rust:latest'; });
refused('poll_response', 'step-folder-escape', 'schema', (d) => { d.step.folder = '../change'; });
refused('poll_response', 'step-cache-path', 'schema', (d) => { d.step.caches = ['/usr/local/cargo']; });
refused('poll_response', 'step-no-argv', 'schema', (d) => { d.step.argv = []; });
refused('poll_response', 'step-argv-nul', 'schema', (d) => { d.step.argv[1] = 'a\u0000b'; });
refused('poll_response', 'step-no-timeout', 'schema', (d) => { d.step.timeout_s = 0; });
refused('poll_response', 'fetch-on-work', 'schema', (d) => { d.step.kind = 'fetch'; });
refused('step_result', 'exited-without-code', 'schema', (d) => { d.exit_code = null; });
refused('step_result', 'timed-out-with-code', 'schema', (d) => { d.ended = 'timed_out'; });
refused('step_result', 'code-256', 'schema', (d) => { d.exit_code = 256; });
refused('step_result', 'step-zero', 'schema', (d) => { d.step_id = 0; });
refused('stop_request', 'free-text', 'schema', (d) => { d.reason = 'the owner asked for it'; });
refused('run_result', 'succeeded-with-reason', 'schema', (d) => { d.reason = 'gate_failed'; });
refused('run_result', 'failed-without-reason', 'schema', (d) => { d.outcome = 'failed'; });
console.log('fixtures written');
