// #120 (ADR-C05 "Chi tiết để runner lái engine", ADR-C06 section 4): what the runner and the core
// read of a stored Run Contract, whatever its schema.
import type { ToolGrant } from '@provex/platform-contracts';
import { describe, expect, it } from 'vitest';

import {
  buildEngineRunContract,
  contractView,
  readContractView,
} from '../../packages/core/src/run-contract/index.js';
import { engineFacts } from './engine-helpers.js';
import { contract } from './helpers.js';

const GRANT: ToolGrant = {
  tool_key: 'project-docs',
  tool_version: '1.0.0',
  transport: 'http',
  image_digest: `sha256:${'d'.repeat(64)}`,
  permissions: ['read_documents'],
  call_rules_sha256: 'a'.repeat(64),
  backing_services: [],
  max_calls: 100,
};

describe('#120: one view of every contract schema', () => {
  it('gives schemas 3 to 5 back as they are', () => {
    const stored = contract();
    expect(contractView(stored)).toBe(stored);
    expect(readContractView(stored)).toEqual(stored);
  });

  it('maps the fields schema 6 has in other places', () => {
    const v6 = buildEngineRunContract(
      engineFacts({
        toolGrants: [GRANT],
        planTools: ['git', 'tool:project-docs'],
        agent: { ...engineFacts().agent, tools: ['git', 'tool:project-docs'] },
      }),
    );
    const view = readContractView(v6);
    expect(view).toMatchObject({
      schema_version: 6,
      run_id: v6.run_id,
      agent_id: v6.agent.agent_id,
      agent_version: v6.agent.agent_version,
      agent_adapter: 'provex-engine',
      autonomy_level: 'L2',
      repo_path: 'apps/web',
      planned_files: v6.planned_files,
      max_budget_usd: '2.5',
      tool_grants: [GRANT],
    });
    // `disabled` in schema 6 is the missing block of schema 5.
    expect(v6.memory.reason).toBe('disabled');
    expect(view).not.toHaveProperty('memory');
  });

  it('reads L1 from a run that may not push', () => {
    const v6 = buildEngineRunContract(engineFacts({ autonomyLevel: 'L1' }));
    expect(contractView(v6).autonomy_level).toBe('L1');
  });

  it('keeps no permission the platform cannot enforce', () => {
    const v6 = buildEngineRunContract(
      engineFacts({
        toolGrants: [GRANT],
        planTools: ['tool:project-docs'],
        agent: { ...engineFacts().agent, tools: ['tool:project-docs'] },
      }),
    );
    const grant = { ...v6.tool_grants[0]!, permissions: ['read_code', 'search_knowledge'] };
    const view = contractView({ ...v6, tool_grants: [grant] } as typeof v6);
    expect(view.tool_grants![0]!.permissions).toEqual(['read_code']);
  });

  it.each([null, {}, { schema_version: 6 }, { schema_version: 7 }, 'text'])(
    'reads nothing from %j',
    (stored) => {
      expect(readContractView(stored)).toBeUndefined();
    },
  );
});
