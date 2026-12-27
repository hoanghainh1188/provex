// Generated from contracts/schema by `just gen-contracts`. Do not edit.

/**
 * Any document that crosses the boundary between the control plane and the engine.
 */
export type ContractDocument = Envelope | RunContract | RunEvent;
export type Uuid = string;
export type Repo = string;
export type GitSha = string;
/**
 * A folder of the repository, relative, no '..', no leading or trailing '/'. '' is the whole repository.
 */
export type RepoPath = string;
export type Sha256 = string;
export type VersionLabel = string;
export type ImageDigest = string;
/**
 * A model gateway name. No space, no '@', no '+' (the run_events CHECK refuses them).
 */
export type Model = string;
/**
 * A register key of an agent, skill, tool or interceptor: unique per tenant, never reused.
 */
export type Key = string;
export type PositiveInt = number;
export type Hook = "pre_llm" | "during_llm" | "post_llm" | "pre_tool" | "post_tool";
export type RiskTier = "low" | "medium" | "high" | "critical";
export type Environment = "dev" | "staging" | "prod";
export type DataClass = "public" | "internal" | "confidential" | "restricted";
/**
 * An action of a run that leaves the sandbox. Delivery actions (merge, deploy) are listed so the engine knows the mode the control plane will apply; the engine never performs them itself.
 */
export type Action = "push_branch" | "open_pr" | "post_comment" | "merge" | "deploy";
export type ApprovalMode = "auto" | "hotl" | "hitl" | "dual" | "forbidden";
/**
 * A USD decimal string greater than zero.
 */
export type PositiveUsd = string;
export type Host = string;
/**
 * ISO 8601 UTC with milliseconds, e.g. 2026-12-27T08:00:00.000Z.
 */
export type Timestamp = string;
/**
 * One event of a run (Engine/gateways -> Control plane). Run events are append-only evidence, so a payload holds only IDs, codes, hashes, versions, counts and USD decimals: never free text, personal data or client data (paths, code, prompts, logs).
 */
export type RunEvent =
  | ContractAccepted
  | ContractRejected
  | EngineStarted
  | SkillLoaded
  | ModelCalled
  | InterceptorDecided
  | InterceptorFailed
  | ToolUsed
  | ToolRefused
  | KnowledgeSearched
  | BudgetWarning
  | LoopDetected
  | GateEvaluated
  | ActionRequested
  | ApprovalDecided
  | ActionExecuted
  | PrOpened
  | AgentFinished
  | AgentStopped
  | AgentFailed
  | RunEnded;
export type EventSource = "control" | "runner" | "engine" | "model_gateway" | "tool_gateway" | "interceptor";
export type Count = number;
/**
 * USD as a decimal string, at most 6 decimals. Never a float.
 */
export type Usd = string;
export type InterceptorDecision = "allow" | "modify" | "deny" | "escalate";
/**
 * A short machine code such as 'expired' or 'G5'.
 */
export type Code = string;
export type Gate = "G1" | "G2" | "G3" | "G4" | "G5" | "G6" | "G7" | "G8";

/**
 * What the control plane hands to the engine.
 */
export interface Envelope {
  contract: RunContract;
  /**
   * OpenBao Transit Ed25519 signature 'vault:v<N>:<base64>'; N is the key version.
   */
  signature: string;
}
/**
 * The signed permission for one agent run (Control plane -> Engine). Schema 6 follows schema 5 of governed-adlc-fw. The signed bytes are the RFC 8785 canonical JSON of the contract. This schema checks the shape; the invariants in README section 4 are checked in code on both sides.
 */
export interface RunContract {
  schema_version: 6;
  run_id: Uuid;
  intent_id: Uuid;
  tenant_id: Uuid;
  project_id: Uuid;
  /**
   * Carried on every Run Event, trace and log line of this run.
   */
  correlation_id: Uuid;
  repo: Repo;
  base_sha: GitSha;
  /**
   * The only branch the agent may push.
   */
  branch: string;
  repo_path: RepoPath;
  plan_id: Uuid;
  plan_sha256: Sha256;
  /**
   * Files or path patterns from the plan approved at G3; G5 compares the real changes with them.
   *
   * @minItems 1
   * @maxItems 1000
   */
  planned_files: string[];
  agent: Agent;
  /**
   * Built-in tool codes and register tools as 'tool:<key>'. Sorted, unique; may be empty.
   *
   * @maxItems 100
   */
  allowed_tools: string[];
  /**
   * One grant per register tool in allowed_tools, sorted by tool_key.
   *
   * @maxItems 20
   */
  tool_grants: ToolGrant[];
  /**
   * The interceptor chain the gateways must apply, sorted by hook then order. May be empty only for an L0 dry run; the built-in interceptors always appear.
   *
   * @maxItems 50
   */
  interceptors: Interceptor[];
  memory: Memory;
  knowledge: null | Knowledge;
  governance: Governance;
  model_policy: ModelPolicy;
  /**
   * Model names allowed for this run's data class. Sorted, unique, at least one.
   *
   * @minItems 1
   * @maxItems 100
   */
  allowed_models: Model[];
  max_budget_usd: PositiveUsd;
  max_iterations: PositiveInt;
  max_duration_min: PositiveInt;
  loop_threshold: PositiveInt;
  /**
   * @minItems 1
   * @maxItems 100
   */
  egress_allowlist: Host[];
  issued_at: Timestamp;
  expires_at: Timestamp;
}
export interface Agent {
  agent_id: Uuid;
  agent_version: VersionLabel;
  /**
   * The runtime that drives the run. provex-engine is the Rust engine (formerly aegis-code).
   */
  adapter: "provex-engine" | "openhands" | "opencode";
  trust_tier: "first_party" | "internal_verified" | "experimental";
  /**
   * SHA-256 of the RFC 8785 canonical JSON of fingerprint_components. The engine recomputes it and refuses a mismatch.
   */
  fingerprint: Sha256;
  fingerprint_components: FingerprintComponents;
}
export interface FingerprintComponents {
  runtime_image_digest: ImageDigest;
  model_ref: Model;
  instructions_sha256: Sha256;
  root_instructions_sha256: null | Sha256;
  /**
   * Sorted by skill_key.
   *
   * @maxItems 50
   */
  skills: {
    skill_key: Key;
    skill_version: VersionLabel;
    sha256: Sha256;
  }[];
  /**
   * Sorted by tool_key.
   *
   * @maxItems 20
   */
  tools: {
    tool_key: Key;
    tool_version: VersionLabel;
    image_digest: ImageDigest;
  }[];
}
/**
 * Same shape as schema 5, with the search_knowledge permission added.
 */
export interface ToolGrant {
  tool_key: Key;
  tool_version: VersionLabel;
  transport: "http";
  image_digest: ImageDigest;
  /**
   * @minItems 1
   */
  permissions: ("read_code" | "read_documents" | "search_knowledge")[];
  call_rules_sha256: Sha256;
  /**
   * @maxItems 10
   */
  backing_services: string[];
  max_calls: PositiveInt;
}
export interface Interceptor {
  interceptor_key: Key;
  interceptor_version: VersionLabel;
  sha256: Sha256;
  hook: Hook;
  order: number;
  /**
   * fail_open is allowed only for an interceptor of trust tier first_party on a non-prod environment (README invariant I8).
   */
  on_failure: "fail_closed" | "fail_open";
  timeout_ms: number;
}
export interface Memory {
  reason: "approved" | "none" | "unapproved" | "revoked" | "tree_truncated" | "disabled";
  version: null | PositiveInt;
  set_sha256: null | Sha256;
}
/**
 * Collections the search_knowledge tool may read in this run.
 */
export interface Knowledge {
  /**
   * Sorted by collection_id.
   *
   * @minItems 1
   * @maxItems 20
   */
  collections: {
    collection_id: Uuid;
    index_version: PositiveInt;
    embedding_model: Model;
  }[];
  max_results: number;
}
/**
 * The resolved autonomy for this run: action x risk tier x environment -> mode. Replaces autonomy_level of schema 5.
 */
export interface Governance {
  risk_tier: RiskTier;
  environment: Environment;
  data_class: DataClass;
  /**
   * The policy version the modes were resolved from.
   */
  policy_sha256: Sha256;
  /**
   * One entry per action, sorted by action. Every action appears.
   *
   * @minItems 5
   * @maxItems 5
   */
  action_modes: ActionMode[];
}
export interface ActionMode {
  action: Action;
  mode: ApprovalMode;
  /**
   * Minutes a person has to block an hotl action. Set for hotl only.
   */
  block_window_min: null | number;
}
/**
 * Where model calls may go (aegis-provider ModelPolicy). allowed_prefixes e.g. ['jp.'] keeps processing in Japan.
 */
export interface ModelPolicy {
  kind: "any" | "allowed_prefixes" | "local_only";
  /**
   * @maxItems 10
   */
  prefixes: string[];
}
/**
 * The engine verified signature, schema, fingerprint and expiry.
 */
export interface ContractAccepted {
  event_schema: 1;
  event_id: Uuid;
  run_id: Uuid;
  tenant_id: Uuid;
  correlation_id: Uuid;
  /**
   * Per run and per source, from 1, no gap. (run_id, source, seq) is unique; a resend with the same event_id is a no-op.
   */
  seq: PositiveInt;
  type: "contract_accepted";
  source: EventSource;
  occurred_at: Timestamp;
  payload: ContractAcceptedPayload;
}
export interface ContractAcceptedPayload {
  contract_sha256: Sha256;
  key_version: PositiveInt;
}
/**
 * The engine refused the contract before any sandbox.
 */
export interface ContractRejected {
  event_schema: 1;
  event_id: Uuid;
  run_id: Uuid;
  tenant_id: Uuid;
  correlation_id: Uuid;
  /**
   * Per run and per source, from 1, no gap. (run_id, source, seq) is unique; a resend with the same event_id is a no-op.
   */
  seq: PositiveInt;
  type: "contract_rejected";
  source: EventSource;
  occurred_at: Timestamp;
  payload: ContractRejectedPayload;
}
export interface ContractRejectedPayload {
  reason:
    | "malformed"
    | "schema_unsupported"
    | "bad_signature"
    | "unknown_contract"
    | "mismatch"
    | "fingerprint_mismatch"
    | "not_yet_valid"
    | "expired"
    | "revoked"
    | "run_not_startable"
    | "tool_not_enforceable"
    | "folder_not_enforceable"
    | "interceptor_not_enforceable";
}
/**
 * The engine began driving the agent.
 */
export interface EngineStarted {
  event_schema: 1;
  event_id: Uuid;
  run_id: Uuid;
  tenant_id: Uuid;
  correlation_id: Uuid;
  /**
   * Per run and per source, from 1, no gap. (run_id, source, seq) is unique; a resend with the same event_id is a no-op.
   */
  seq: PositiveInt;
  type: "engine_started";
  source: EventSource;
  occurred_at: Timestamp;
  payload: EngineStartedPayload;
}
export interface EngineStartedPayload {
  engine_version: VersionLabel;
  agent_fingerprint: Sha256;
  max_iterations: PositiveInt;
  max_duration_min: PositiveInt;
}
/**
 * A skill of the fingerprint was loaded, hash checked.
 */
export interface SkillLoaded {
  event_schema: 1;
  event_id: Uuid;
  run_id: Uuid;
  tenant_id: Uuid;
  correlation_id: Uuid;
  /**
   * Per run and per source, from 1, no gap. (run_id, source, seq) is unique; a resend with the same event_id is a no-op.
   */
  seq: PositiveInt;
  type: "skill_loaded";
  source: EventSource;
  occurred_at: Timestamp;
  payload: SkillLoadedPayload;
}
export interface SkillLoadedPayload {
  skill_key: Key;
  skill_version: VersionLabel;
  sha256: Sha256;
}
/**
 * One model call through the Model Gateway. Codes and counts only, never a prompt.
 */
export interface ModelCalled {
  event_schema: 1;
  event_id: Uuid;
  run_id: Uuid;
  tenant_id: Uuid;
  correlation_id: Uuid;
  /**
   * Per run and per source, from 1, no gap. (run_id, source, seq) is unique; a resend with the same event_id is a no-op.
   */
  seq: PositiveInt;
  type: "model_called";
  source: EventSource;
  occurred_at: Timestamp;
  payload: ModelCalledPayload;
}
export interface ModelCalledPayload {
  model: Model;
  input_tokens: Count;
  cached_input_tokens: Count;
  output_tokens: Count;
  cost_usd: Usd;
  duration_ms: Count;
}
/**
 * An interceptor returned a decision other than allow, or allow on a sampled call.
 */
export interface InterceptorDecided {
  event_schema: 1;
  event_id: Uuid;
  run_id: Uuid;
  tenant_id: Uuid;
  correlation_id: Uuid;
  /**
   * Per run and per source, from 1, no gap. (run_id, source, seq) is unique; a resend with the same event_id is a no-op.
   */
  seq: PositiveInt;
  type: "interceptor_decided";
  source: EventSource;
  occurred_at: Timestamp;
  payload: InterceptorDecidedPayload;
}
export interface InterceptorDecidedPayload {
  interceptor_key: Key;
  interceptor_version: VersionLabel;
  hook: Hook;
  decision: InterceptorDecision;
  duration_ms: Count;
  reason?: Code;
}
/**
 * An interceptor errored or timed out; on_failure says what the gateway did.
 */
export interface InterceptorFailed {
  event_schema: 1;
  event_id: Uuid;
  run_id: Uuid;
  tenant_id: Uuid;
  correlation_id: Uuid;
  /**
   * Per run and per source, from 1, no gap. (run_id, source, seq) is unique; a resend with the same event_id is a no-op.
   */
  seq: PositiveInt;
  type: "interceptor_failed";
  source: EventSource;
  occurred_at: Timestamp;
  payload: InterceptorFailedPayload;
}
export interface InterceptorFailedPayload {
  interceptor_key: Key;
  hook: Hook;
  reason: "timeout" | "error" | "unreachable" | "bad_response";
  on_failure: "fail_closed" | "fail_open";
}
/**
 * Once per register tool at run end, counted by the Tool Gateway.
 */
export interface ToolUsed {
  event_schema: 1;
  event_id: Uuid;
  run_id: Uuid;
  tenant_id: Uuid;
  correlation_id: Uuid;
  /**
   * Per run and per source, from 1, no gap. (run_id, source, seq) is unique; a resend with the same event_id is a no-op.
   */
  seq: PositiveInt;
  type: "tool_used";
  source: EventSource;
  occurred_at: Timestamp;
  payload: ToolUsedPayload;
}
export interface ToolUsedPayload {
  tool_key: Key;
  calls: Count;
  failed_calls: Count;
  refused_calls: Count;
}
/**
 * The first call the Tool Gateway refused for a reason, once per reason.
 */
export interface ToolRefused {
  event_schema: 1;
  event_id: Uuid;
  run_id: Uuid;
  tenant_id: Uuid;
  correlation_id: Uuid;
  /**
   * Per run and per source, from 1, no gap. (run_id, source, seq) is unique; a resend with the same event_id is a no-op.
   */
  seq: PositiveInt;
  type: "tool_refused";
  source: EventSource;
  occurred_at: Timestamp;
  payload: ToolRefusedPayload;
}
export interface ToolRefusedPayload {
  reason: "max_calls" | "tool_not_allowed" | "argument_refused" | "key_refused" | "interceptor_denied";
  tool_key?: Key;
}
/**
 * A search_knowledge call. Never the query or a document name.
 */
export interface KnowledgeSearched {
  event_schema: 1;
  event_id: Uuid;
  run_id: Uuid;
  tenant_id: Uuid;
  correlation_id: Uuid;
  /**
   * Per run and per source, from 1, no gap. (run_id, source, seq) is unique; a resend with the same event_id is a no-op.
   */
  seq: PositiveInt;
  type: "knowledge_searched";
  source: EventSource;
  occurred_at: Timestamp;
  payload: KnowledgeSearchedPayload;
}
export interface KnowledgeSearchedPayload {
  collection_id: Uuid;
  results: Count;
  duration_ms: Count;
}
/**
 * Spend crossed a warning threshold.
 */
export interface BudgetWarning {
  event_schema: 1;
  event_id: Uuid;
  run_id: Uuid;
  tenant_id: Uuid;
  correlation_id: Uuid;
  /**
   * Per run and per source, from 1, no gap. (run_id, source, seq) is unique; a resend with the same event_id is a no-op.
   */
  seq: PositiveInt;
  type: "budget_warning";
  source: EventSource;
  occurred_at: Timestamp;
  payload: BudgetWarningPayload;
}
export interface BudgetWarningPayload {
  spend_usd: Usd;
  max_budget_usd: PositiveUsd;
  percent: Count;
}
/**
 * Identical consecutive tool calls reached loop_threshold.
 */
export interface LoopDetected {
  event_schema: 1;
  event_id: Uuid;
  run_id: Uuid;
  tenant_id: Uuid;
  correlation_id: Uuid;
  /**
   * Per run and per source, from 1, no gap. (run_id, source, seq) is unique; a resend with the same event_id is a no-op.
   */
  seq: PositiveInt;
  type: "loop_detected";
  source: EventSource;
  occurred_at: Timestamp;
  payload: LoopDetectedPayload;
}
export interface LoopDetectedPayload {
  identical_calls: Count;
  threshold: PositiveInt;
  idle_minutes: Count;
}
/**
 * A gate ran.
 */
export interface GateEvaluated {
  event_schema: 1;
  event_id: Uuid;
  run_id: Uuid;
  tenant_id: Uuid;
  correlation_id: Uuid;
  /**
   * Per run and per source, from 1, no gap. (run_id, source, seq) is unique; a resend with the same event_id is a no-op.
   */
  seq: PositiveInt;
  type: "gate_evaluated";
  source: EventSource;
  occurred_at: Timestamp;
  payload: GateEvaluatedPayload;
}
export interface GateEvaluatedPayload {
  gate: Gate;
  result: "pass" | "fail" | "escalate";
  policy_sha256: Sha256;
  findings: Count;
}
/**
 * The run asks to take an action that leaves the sandbox.
 */
export interface ActionRequested {
  event_schema: 1;
  event_id: Uuid;
  run_id: Uuid;
  tenant_id: Uuid;
  correlation_id: Uuid;
  /**
   * Per run and per source, from 1, no gap. (run_id, source, seq) is unique; a resend with the same event_id is a no-op.
   */
  seq: PositiveInt;
  type: "action_requested";
  source: EventSource;
  occurred_at: Timestamp;
  payload: ActionRequestedPayload;
}
export interface ActionRequestedPayload {
  action: Action;
  mode: ApprovalMode;
  approval_id?: Uuid;
}
/**
 * A person (never an agent) decided an hotl/hitl/dual approval, or it expired.
 */
export interface ApprovalDecided {
  event_schema: 1;
  event_id: Uuid;
  run_id: Uuid;
  tenant_id: Uuid;
  correlation_id: Uuid;
  /**
   * Per run and per source, from 1, no gap. (run_id, source, seq) is unique; a resend with the same event_id is a no-op.
   */
  seq: PositiveInt;
  type: "approval_decided";
  source: EventSource;
  occurred_at: Timestamp;
  payload: ApprovalDecidedPayload;
}
export interface ApprovalDecidedPayload {
  approval_id: Uuid;
  action: Action;
  decision: "approved" | "rejected" | "blocked" | "expired" | "withdrawn";
  approvals: Count;
}
/**
 * The action ran, or failed.
 */
export interface ActionExecuted {
  event_schema: 1;
  event_id: Uuid;
  run_id: Uuid;
  tenant_id: Uuid;
  correlation_id: Uuid;
  /**
   * Per run and per source, from 1, no gap. (run_id, source, seq) is unique; a resend with the same event_id is a no-op.
   */
  seq: PositiveInt;
  type: "action_executed";
  source: EventSource;
  occurred_at: Timestamp;
  payload: ActionExecutedPayload;
}
export interface ActionExecutedPayload {
  action: Action;
  outcome: "done" | "failed";
  reason?: Code;
}
/**
 * The run opened a pull request.
 */
export interface PrOpened {
  event_schema: 1;
  event_id: Uuid;
  run_id: Uuid;
  tenant_id: Uuid;
  correlation_id: Uuid;
  /**
   * Per run and per source, from 1, no gap. (run_id, source, seq) is unique; a resend with the same event_id is a no-op.
   */
  seq: PositiveInt;
  type: "pr_opened";
  source: EventSource;
  occurred_at: Timestamp;
  payload: PrOpenedPayload;
}
export interface PrOpenedPayload {
  pr_number: PositiveInt;
  head_sha: GitSha;
}
/**
 * The agent stopped on its own with a result.
 */
export interface AgentFinished {
  event_schema: 1;
  event_id: Uuid;
  run_id: Uuid;
  tenant_id: Uuid;
  correlation_id: Uuid;
  /**
   * Per run and per source, from 1, no gap. (run_id, source, seq) is unique; a resend with the same event_id is a no-op.
   */
  seq: PositiveInt;
  type: "agent_finished";
  source: EventSource;
  occurred_at: Timestamp;
  payload: AgentFinishedPayload;
}
export interface AgentFinishedPayload {
  iterations: Count;
  changed_files: Count;
  input_tokens: Count;
  output_tokens: Count;
  cost_usd: Usd;
}
/**
 * The agent was stopped (kill, budget, time, loop).
 */
export interface AgentStopped {
  event_schema: 1;
  event_id: Uuid;
  run_id: Uuid;
  tenant_id: Uuid;
  correlation_id: Uuid;
  /**
   * Per run and per source, from 1, no gap. (run_id, source, seq) is unique; a resend with the same event_id is a no-op.
   */
  seq: PositiveInt;
  type: "agent_stopped";
  source: EventSource;
  occurred_at: Timestamp;
  payload: AgentStoppedPayload;
}
export interface AgentStoppedPayload {
  reason: "kill" | "budget" | "duration" | "iterations" | "loop" | "interceptor_denied";
  method: "graceful" | "forced";
}
/**
 * The agent or engine failed.
 */
export interface AgentFailed {
  event_schema: 1;
  event_id: Uuid;
  run_id: Uuid;
  tenant_id: Uuid;
  correlation_id: Uuid;
  /**
   * Per run and per source, from 1, no gap. (run_id, source, seq) is unique; a resend with the same event_id is a no-op.
   */
  seq: PositiveInt;
  type: "agent_failed";
  source: EventSource;
  occurred_at: Timestamp;
  payload: AgentFailedPayload;
}
export interface AgentFailedPayload {
  reason: Code;
}
/**
 * The last event of every run.
 */
export interface RunEnded {
  event_schema: 1;
  event_id: Uuid;
  run_id: Uuid;
  tenant_id: Uuid;
  correlation_id: Uuid;
  /**
   * Per run and per source, from 1, no gap. (run_id, source, seq) is unique; a resend with the same event_id is a no-op.
   */
  seq: PositiveInt;
  type: "run_ended";
  source: EventSource;
  occurred_at: Timestamp;
  payload: RunEndedPayload;
}
export interface RunEndedPayload {
  status: "succeeded" | "failed" | "stopped" | "refused";
  stop_reason?: Code;
}
