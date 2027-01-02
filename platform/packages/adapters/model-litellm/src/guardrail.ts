// LiteLLM's Generic Guardrail API (v1.116.0, checked live: design/ADR-C08 §1), as the Interceptor
// Service receives it (issue #122). LiteLLM fills in the key's alias and team itself, after it checked the
// key: nothing in the body or a header of the agent's request changes them.
import { UUID } from './mapping.js';

/** The path LiteLLM adds to the `api_base` of a guardrail. */
export const GUARDRAIL_PATH = '/beta/litellm_basic_guardrail_api';

export interface KeyIdentity {
  readonly keyAlias: string | null;
  readonly teamId: string | null;
}

export interface GuardrailRequest extends KeyIdentity {
  readonly model: string | null;
  readonly texts: readonly string[];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A string, null when there is none, undefined when it is something else. */
function textOrNull(value: unknown): string | null | undefined {
  if (value === undefined || value === null) return null;
  return typeof value === 'string' ? value : undefined;
}

/** Reads only what the service needs. Undefined for a body that is not one of LiteLLM's. */
export function parseGuardrailRequest(body: string): GuardrailRequest | undefined {
  let value: unknown;
  try {
    value = JSON.parse(body);
  } catch {
    return undefined;
  }
  if (!isRecord(value) || !isRecord(value.request_data)) return undefined;
  const keyAlias = textOrNull(value.request_data.user_api_key_alias);
  const teamId = textOrNull(value.request_data.user_api_key_team_id);
  const model = textOrNull(value.model);
  const texts: unknown = value.texts ?? [];
  if (keyAlias === undefined || teamId === undefined || model === undefined) return undefined;
  if (!Array.isArray(texts) || !texts.every((text) => typeof text === 'string')) return undefined;
  return { keyAlias, teamId, model, texts };
}

/** LiteLLM lets a call through when `action` is missing or unknown, so there is no other form. */
export type GuardrailAnswer =
  | { readonly action: 'NONE' }
  | { readonly action: 'GUARDRAIL_INTERVENED'; readonly texts: readonly string[] }
  | { readonly action: 'BLOCKED'; readonly blocked_reason: string };

export function guardrailAnswer(
  decision:
    | { readonly outcome: 'allow' }
    | { readonly outcome: 'modify'; readonly texts: readonly string[] }
    | { readonly outcome: 'deny'; readonly reason: string },
): GuardrailAnswer {
  switch (decision.outcome) {
    case 'allow':
      return { action: 'NONE' };
    case 'modify':
      return { action: 'GUARDRAIL_INTERVENED', texts: decision.texts };
    case 'deny':
      return { action: 'BLOCKED', blocked_reason: decision.reason };
  }
}

export interface KeyOwner {
  /** `tool`: the own key of a register tool in the run. */
  readonly kind: 'run' | 'tool';
  /** The run, or for `run` also an evaluation run. */
  readonly runId: string;
  readonly tenantSlug: string;
}

const TEAM = /^sdlc-tenant-([a-z0-9][a-z0-9-]{0,62})$/;
const ALIAS = /^(?:run-(.{36})|tool-(.{36})-[a-z][a-z0-9-]{1,62})$/;

/** The run a virtual key was issued for: the reverse of `runKeyAlias`, `toolKeyAlias` and `tenantTeamId`. */
export function keyOwner({ keyAlias, teamId }: KeyIdentity): KeyOwner | undefined {
  const tenantSlug = TEAM.exec(teamId ?? '')?.[1];
  const alias = ALIAS.exec(keyAlias ?? '');
  const runId = alias?.[1] ?? alias?.[2];
  if (tenantSlug === undefined || runId === undefined || !UUID.test(runId)) return undefined;
  return { kind: alias?.[1] === undefined ? 'tool' : 'run', runId, tenantSlug };
}
