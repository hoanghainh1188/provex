// #120 (ADR-C06 section 4): the code that reads a stored Run Contract also reads schema 6. The
// same code with schemas 3 to 5: `context-snapshot`, `gate-g6-publish`, `publish-run` and the unit
// test `knowledge-read-record`.
import type { ToolGrant } from '@provex/platform-contracts';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { publishRun, recordContextSnapshot } from '../../../apps/runner/src/index.js';
import { runToolGrants } from '../../../packages/core/src/tools/credentials.js';
import { pullRequestBody } from '../../../packages/core/src/workflow/publish.js';
import { seedEngineRun } from './engine-run-seed.js';
import { createTestDatabase, describeDb, type TestDatabase } from './helpers.js';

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

describeDb('#120: a stored Run Contract v6', () => {
  let t: TestDatabase;
  beforeAll(async () => {
    t = await createTestDatabase();
  }, 60_000);
  afterAll(async () => {
    await t?.drop();
  });

  it('gives its tool grants, so their credentials are found and revoked', async () => {
    const run = await seedEngineRun(t, 'running', { toolGrants: [GRANT] });
    expect(await runToolGrants(run.scope, run.runId)).toEqual([GRANT]);
  });

  it('gets a context snapshot', async () => {
    const run = await seedEngineRun(t, 'running');
    await run.scope.runEvents.append(run.runId, 'agent_started', {
      max_iterations: 40,
      max_duration_min: 60,
    });
    await recordContextSnapshot(
      run.scope as unknown as Parameters<typeof recordContextSnapshot>[0],
      undefined,
      run.runId,
      undefined,
    );
    const types = (await run.scope.runEvents.list(run.runId)).map((e) => e.event_type);
    expect(types).toContain('context_snapshot');
  });

  it.each(['L1', 'L2'] as const)(
    'names the autonomy level %s in the pull request',
    async (level) => {
      const run = await seedEngineRun(t, 'running', { autonomyLevel: level });
      const row = await run.scope.runs.getById(run.runId);
      const intent = await run.scope.intents.getById(row!.intent_id);
      const body = await pullRequestBody(run.scope, intent!, row!, 'e'.repeat(64));
      expect(body).toContain(level);
    },
  );

  // `changes_missing` is the check after the contract's: this run stored no diff.
  it('is accepted by the push', async () => {
    const run = await seedEngineRun(t, 'running');
    const now = new Date();
    await run.scope.runs.end(run.runId, {
      from: ['running'],
      to: 'succeeded',
      source: 'runner',
      now,
      finishedAt: now,
    });
    const deps = { db: t.app, diffEvidence: {} } as unknown as Parameters<typeof publishRun>[0];
    const input = { tenantId: run.tenantId, runId: run.runId, wrappedPushToken: 'unused' };
    expect(await publishRun(deps, input)).toEqual({
      outcome: 'refused',
      reason: 'changes_missing',
    });
  });
});
