// A run with a Run Contract v6 on the test database (#118). The contract is not signed: what reads
// it here is the stored document.
import crypto from 'node:crypto';

import { createSimplePolicyEngine } from '@provex/adapter-policy-simple';
import type { RunStatus, ToolGrant } from '@provex/platform-contracts';
import { type RawBuilder, sql } from 'kysely';

import type { TenantScope } from '../../../packages/core/src/db/tenant-scope.js';
import { parseTenantId } from '../../../packages/core/src/db/tenant-id.js';
import { Registry } from '../../../packages/core/src/registry/registry.js';
import { issueEngineRunContract } from '../../../packages/core/src/run-contract/index.js';
import type { EventRun } from '../../run-contract/engine-event-helpers.js';
import { seedAgent } from '../agent-seed.js';
import { seedAiRecord } from '../ai-record-seed.js';
import type { TestDatabase } from './helpers.js';

const NOW = new Date('2027-01-01T08:00:00.000Z');
export const ENGINE_MODEL = 'anthropic/claude-haiku-4-5-20251001';
const SHA = (c: string) => c.repeat(64);

const registry = new Registry({
  policyFactory: (config) => createSimplePolicyEngine({ config }),
  now: () => NOW,
});

export interface EngineRun extends EventRun {
  readonly scope: TenantScope;
  readonly slug: string;
  readonly intentId: string;
  readonly intentCode: string;
  readonly personA: string;
}

export interface EngineRunOptions {
  readonly autonomyLevel?: 'L1' | 'L2';
  readonly toolGrants?: readonly ToolGrant[];
  /** Links a spec with this text, as G2 approves it. */
  readonly spec?: string;
}

export const SPEC_PATH = 'docs/specs/labels.md';
export const PLAN_SUMMARY = 'Add Japanese labels to the product list.';

export async function seedEngineRun(
  t: TestDatabase,
  status: RunStatus,
  options: EngineRunOptions = {},
): Promise<EngineRun> {
  const toolGrants = options.toolGrants ?? [];
  const tools = ['git', 'editor', ...toolGrants.map((grant) => `tool:${grant.tool_key}`)];
  const slug = `events-${crypto.randomUUID().slice(0, 8)}`;
  const tenant = await t.app.system.createTenant({ slug, name: slug });
  const scope = t.app.forTenant(parseTenantId(tenant.id));
  const project = await scope.projects.create({
    slug: 'shop',
    name: 'Shop',
    git_provider: 'github',
    repo_full_name: 'org/pilot-order-inventory',
  });
  const personA = (await scope.users.create({ display_name: 'a', email: 'a@example.com' })).id;
  await seedAiRecord(scope, project.id, personA);
  const intent = await registry.createIntent(scope, {
    projectId: project.id,
    title: 'Add Japanese labels',
    createdBy: personA,
    riskTier: 'low',
    dataClass: 'internal',
  });
  if (options.spec !== undefined) {
    await registry.linkSpec(scope, intent.id, {
      path: SPEC_PATH,
      commitSha: 'a'.repeat(40),
      contentSha256: crypto.createHash('sha256').update(options.spec).digest('hex'),
      structure: 'manual_heading',
      acceptanceCriteria: 1,
      actorType: 'human',
      actorId: personA,
    });
  }
  const plan = await registry.submitPlan(scope, intent.id, {
    plannedFiles: ['src/products/**'],
    summary: PLAN_SUMMARY,
    planSha256: SHA('b'),
    actorType: 'human',
    actorId: personA,
  });
  const agent = await seedAgent(scope, personA, { version: '1.4.0', tools });
  const { run, envelope } = await issueEngineRunContract(
    scope,
    {
      intentId: intent.id,
      planId: plan.id,
      baseSha: 'a'.repeat(40),
      agent: {
        id: agent.id,
        version: '1.4.0',
        instructionsSha256: SHA('c'),
        rootInstructionsSha256: null,
        tools,
        runtimeImageDigest: `sha256:${SHA('e')}`,
        modelRef: ENGINE_MODEL,
      },
      planTools: tools,
      toolGrants,
      autonomyLevel: options.autonomyLevel ?? 'L2',
      maxBudgetUsd: '2',
      maxIterations: 40,
      maxDurationMin: 60,
      allowedModels: [ENGINE_MODEL],
      egressAllowlist: ['litellm:4000'],
      triggeredBy: null,
    },
    {
      signer: {
        sign: () => Promise.resolve({ signature: `vault:v1:${'A'.repeat(86)}==`, keyVersion: 1 }),
      },
      registry,
      now: () => NOW,
    },
  );
  if (status !== 'queued') {
    await sql`UPDATE runs SET status = ${status} WHERE tenant_id = ${tenant.id} AND id = ${run.id}`.execute(
      t.appAs(scope.tenantId),
    );
  }
  return {
    scope,
    personA,
    slug,
    intentId: intent.id,
    intentCode: intent.code,
    runId: run.id,
    tenantId: tenant.id,
    correlationId: envelope.contract.correlation_id,
  };
}

/** Changes the stored contract, which is append-only: as the owner, without the triggers. */
export async function changeContract(
  t: TestDatabase,
  runId: string,
  change: object,
  base: RawBuilder<unknown> = sql`contract_json`,
): Promise<void> {
  await t.owner.transaction().execute(async (tx) => {
    await sql`ALTER TABLE run_contracts DISABLE TRIGGER USER`.execute(tx);
    await sql`UPDATE run_contracts SET contract_json = ${base} || ${JSON.stringify(change)}::jsonb
      WHERE run_id = ${runId}`.execute(tx);
    await sql`ALTER TABLE run_contracts ENABLE TRIGGER USER`.execute(tx);
  });
}
