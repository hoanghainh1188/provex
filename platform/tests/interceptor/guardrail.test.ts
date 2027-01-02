// #122 (ADR-C08 D1–D3): LiteLLM's Generic Guardrail API (v1.116.0) on the wire, and the run a virtual
// key belongs to.
import { describe, expect, it } from 'vitest';

import {
  guardrailAnswer,
  keyOwner,
  parseGuardrailRequest,
  runKeyAlias,
  tenantTeamId,
  toolKeyAlias,
} from '../../packages/adapters/model-litellm/src/index.js';

const RUN = '0b9d4f8e-1c2a-4b7e-9f10-2a3b4c5d6e7f';

const body = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    input_type: 'request',
    model: 'claude',
    texts: ['hello'],
    request_data: {
      user_api_key_alias: `run-${RUN}`,
      user_api_key_team_id: 'sdlc-tenant-acme',
    },
    ...over,
  });

describe('the request', () => {
  it('gives the key, the model and the texts, and nothing else', () => {
    expect(parseGuardrailRequest(body())).toEqual({
      keyAlias: `run-${RUN}`,
      teamId: 'sdlc-tenant-acme',
      model: 'claude',
      texts: ['hello'],
    });
  });

  it('takes a call without texts or model (an answer with tool calls only)', () => {
    expect(parseGuardrailRequest(body({ model: null, texts: null }))).toMatchObject({
      model: null,
      texts: [],
    });
  });

  it('a key without an alias or a team has none', () => {
    expect(parseGuardrailRequest(body({ request_data: {} }))).toMatchObject({
      keyAlias: null,
      teamId: null,
    });
  });

  it.each([
    ['not JSON', 'x'],
    ['not an object', '[]'],
    ['no request_data', body({ request_data: undefined })],
    ['texts of numbers', body({ texts: [1] })],
    ['a model that is an object', body({ model: {} })],
    ['an alias that is a number', body({ request_data: { user_api_key_alias: 1 } })],
  ])('is refused when it is bad: %s', (_, text) => {
    expect(parseGuardrailRequest(text)).toBeUndefined();
  });
});

describe('the answer has one of the three known actions', () => {
  it('allow, modify, deny', () => {
    expect(guardrailAnswer({ outcome: 'allow' })).toEqual({ action: 'NONE' });
    expect(guardrailAnswer({ outcome: 'modify', texts: ['x'] })).toEqual({
      action: 'GUARDRAIL_INTERVENED',
      texts: ['x'],
    });
    expect(guardrailAnswer({ outcome: 'deny', reason: 'model_not_allowed' })).toEqual({
      action: 'BLOCKED',
      blocked_reason: 'model_not_allowed',
    });
  });
});

describe('the run of a key', () => {
  it('reads back what the gateway adapter wrote', () => {
    const teamId = tenantTeamId('acme');
    expect(keyOwner({ keyAlias: runKeyAlias(RUN), teamId })).toEqual({
      kind: 'run',
      runId: RUN,
      tenantSlug: 'acme',
    });
    expect(keyOwner({ keyAlias: toolKeyAlias(RUN, 'docs'), teamId })).toEqual({
      kind: 'tool',
      runId: RUN,
      tenantSlug: 'acme',
    });
  });

  it.each([
    [null, 'sdlc-tenant-acme'],
    [`run-${RUN}`, null],
    [`run-${RUN}`, 'acme'],
    [`run-${RUN}`, 'sdlc-tenant-'],
    [`run-${RUN}-x`, 'sdlc-tenant-acme'],
    ['run-1', 'sdlc-tenant-acme'],
    [`tool-${RUN}`, 'sdlc-tenant-acme'],
    [`x-run-${RUN}`, 'sdlc-tenant-acme'],
    [`run-${RUN}\n`, 'sdlc-tenant-acme'],
  ])('is unknown for %j of %j', (keyAlias, teamId) => {
    expect(keyOwner({ keyAlias, teamId })).toBeUndefined();
  });
});
