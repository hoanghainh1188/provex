// #114 AC3, ADR-C07 D7: the fingerprints the platform puts in a Run Contract v6 are the ones of the
// shared fixture, which the engine's check of I3 computes too (provex-contract/src/invariants.rs).
import fs from 'node:fs';
import path from 'node:path';

import type { ToolGrant } from '@provex/platform-contracts';
import { describe, expect, it } from 'vitest';

import {
  buildEngineRunContract,
  type EngineRunContract,
} from '../../packages/core/src/run-contract/index.js';
import { engineFacts } from './engine-helpers.js';

type Components = EngineRunContract['agent']['fingerprint_components'];

const CASES = JSON.parse(
  fs.readFileSync(
    path.resolve(__dirname, '../../../contracts/fixtures/fingerprint/components.json'),
    'utf8',
  ),
) as { name: string; components: Components; fingerprint: string }[];

const grantOf = (tool: Components['tools'][number]): ToolGrant => ({
  tool_key: tool.tool_key,
  tool_version: tool.tool_version,
  transport: 'http',
  image_digest: tool.image_digest,
  permissions: ['read_documents'],
  call_rules_sha256: 'a'.repeat(64),
  backing_services: [],
  max_calls: 10,
});

describe('the agent fingerprint of a contract v6', () => {
  it.each(CASES)('$name', ({ components, fingerprint }) => {
    const facts = engineFacts();
    const tools = components.tools.map((t) => `tool:${t.tool_key}`);
    const { agent } = buildEngineRunContract({
      ...facts,
      agent: {
        ...facts.agent,
        runtimeImageDigest: components.runtime_image_digest,
        modelRef: components.model_ref,
        instructionsSha256: components.instructions_sha256,
        rootInstructionsSha256: components.root_instructions_sha256,
        tools: [...facts.agent.tools, ...tools],
      },
      planTools: [...facts.planTools, ...tools],
      toolGrants: components.tools.map(grantOf),
      allowedModels: [components.model_ref],
    });
    expect(agent.fingerprint_components).toEqual(components);
    expect(agent.fingerprint).toBe(fingerprint);
  });

  it('a changed model, instructions file or image each gives another fingerprint', () => {
    expect(new Set(CASES.map((c) => c.fingerprint)).size).toBe(CASES.length);
  });
});
