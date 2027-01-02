// #114 on a live PostgreSQL (design/ADR-C07): the ProvEx Engine as an agent of the register.
// - D2: its image is pinned in the register, by the code and by the database; a new image is a new
//   version, and a version that is not approved starts no run.
// - D3: the trust tier comes from the platform.
// - D4: `prepareRun` issues a Run Contract v6 for it, with the real Cost Controller; the runner
//   refuses it until the gateway applies its interceptors (#122), and that ends after `run.contract_attempts_max` contracts.
import type { CreateRunKey, ModelGateway } from '@provex/platform-contracts';
import { parseContract } from '@provex/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  AgentRegisterError,
  changeAgentStatus,
  registerAgent,
  updateAgent,
  type RegisterAgent,
} from '../../../packages/core/src/agents/index.js';
import { CostController, toMicros } from '../../../packages/core/src/cost/index.js';
import { DbError } from '../../../packages/core/src/db/errors.js';
import {
  runContractBytes,
  verifyRunContract,
  type EngineRunContract,
} from '../../../packages/core/src/run-contract/index.js';
import {
  acknowledgeEscalation,
  decideEscalation,
} from '../../../packages/core/src/escalation/decide.js';
import { finishRun, startRun } from '../../../packages/core/src/workflow/run-lifecycle.js';
import { FakeTransit } from '../../run-contract/helpers.js';
import { seedAgent, type SeededAgent } from '../agent-seed.js';
import {
  AGENTS_MD,
  atG4,
  BASE_1,
  harness,
  MODEL,
  sha256,
  T0,
  type Harness,
} from '../g4-harness.js';
import { createTestDatabase, describeDb, type TestDatabase } from './helpers.js';

const SHA = (c: string) => c.repeat(64);
const IMAGE = { ref: 'localhost:5000/provex/engine', digest: `sha256:${SHA('e')}` };
const OTHER_IMAGE = { ref: IMAGE.ref, digest: `sha256:${SHA('f')}` };

async function codeOf(work: Promise<unknown>): Promise<string> {
  try {
    await work;
  } catch (error) {
    if (error instanceof AgentRegisterError) return `${error.code}:${error.field ?? ''}`;
    if (error instanceof DbError) return `db:${error.code}`;
    throw error;
  }
  return 'resolved';
}

describeDb('#114: the ProvEx Engine in the agent register', () => {
  let db: TestDatabase;
  let t: Harness;

  beforeAll(async () => {
    db = await createTestDatabase();
    t = await harness(db);
  }, 60_000);

  afterAll(async () => {
    await t?.f.close();
    await db?.drop();
  });

  describe('the pinned image (ADR-C07 D2)', () => {
    let count = 0;
    const input = (extra: Partial<RegisterAgent> = {}): RegisterAgent => ({
      agentKey: `engine-${String(++count)}`,
      version: '1.0.0',
      ownerId: t.f.users.a,
      modelRef: MODEL,
      instructionsRef: 'AGENTS.md@v1',
      instructionsSha256: SHA('c'),
      allowedTools: ['terminal'],
      maxAutonomy: 'L2',
      approvedEnvironments: ['sandbox'],
      adapter: 'provex-engine',
      runtimeImage: IMAGE,
      now: T0,
      ...extra,
    });

    it('stores the image; the audit event has its digest, never its name', async () => {
      const agent = await registerAgent(t.f.scope, input());
      expect(agent).toMatchObject({
        adapter: 'provex-engine',
        runtime_image_ref: IMAGE.ref,
        runtime_image_digest: IMAGE.digest,
      });
      const [event] = await t.f.scope.audit.listForEntity(agent.id, ['agent.registered']);
      expect(event?.payload).toMatchObject({ runtime_image_sha256: SHA('e') });
      expect(JSON.stringify(event?.payload)).not.toContain(IMAGE.ref);
    });

    it('an engine agent needs the image, and no other agent has one', async () => {
      const { scope } = t.f;
      const refused = 'invalid_input:runtime_image';
      expect(await codeOf(registerAgent(scope, input({ runtimeImage: null })))).toBe(refused);
      expect(await codeOf(registerAgent(scope, input({ adapter: 'openhands' })))).toBe(refused);
      const agent = await registerAgent(scope, input());
      const change = (extra: object) =>
        codeOf(updateAgent(scope, agent.agent_key, { version: '2', ...extra }));
      expect(await change({ runtimeImage: null })).toBe(refused);
      expect(await change({ adapter: 'openhands' })).toBe(refused);
      expect(await change({ adapter: 'openhands', runtimeImage: null })).toBe('resolved');
    });

    it('the database refuses the same, whoever writes', async () => {
      const agent = await registerAgent(t.f.scope, input());
      const write = (update: Parameters<typeof t.f.scope.agents.update>[1]) =>
        codeOf(t.f.scope.agents.update(agent.id, update, T0));
      expect(await write({ version: '2', runtimeImage: null })).toMatch(/^db:/);
      expect(await write({ version: '2', adapter: 'openhands' })).toMatch(/^db:/);
      const tagged = { ...IMAGE, ref: 'provex/engine:1.0' };
      expect(await write({ version: '2', runtimeImage: tagged })).toMatch(/^db:/);
      // The trigger: an image never changes inside a version.
      expect(await write({ runtimeImage: OTHER_IMAGE })).toBe('db:immutable');
      expect(await write({ version: '2', runtimeImage: OTHER_IMAGE })).toBe('resolved');
    });

    it('an active agent keeps its image: suspend it, then a new version', async () => {
      const { scope } = t.f;
      const { agent_key: key } = await registerAgent(scope, input());
      await changeAgentStatus(scope, key, { to: 'active', now: T0 });
      const change = () => updateAgent(scope, key, { version: '1.1.0', runtimeImage: OTHER_IMAGE });
      expect(await codeOf(change())).toBe('config_change_not_allowed:');
      await changeAgentStatus(scope, key, { to: 'suspended', reason: 'replaced', now: T0 });
      expect(
        await codeOf(updateAgent(scope, key, { version: '1.0.0', runtimeImage: OTHER_IMAGE })),
      ).toBe('version_unchanged:');
      expect(await change()).toMatchObject({
        version: '1.1.0',
        status: 'suspended',
        runtime_image_digest: OTHER_IMAGE.digest,
      });
    });
  });

  describe('a run of the engine (ADR-C07 D4)', () => {
    let engine: SeededAgent;
    const transit = new FakeTransit();

    /** The model gateway: it only gives a key. */
    const gateway = {
      ensureTenantBudget: () => Promise.resolve({ tenantGroupId: 'group' }),
      createRunKey: (input: Parameters<ModelGateway['createRunKey']>[0]) => {
        labels.push(input.labels);
        keys.push({
          models: input.models,
          maxBudgetUsd: input.maxBudgetUsd,
          messagesOnly: input.messagesOnly,
        });
        return Promise.resolve({
          keyId: SHA('1'),
          key: { reveal: () => 'sk-virtual' },
          expiresAt: T0,
        });
      },
    } as unknown as ModelGateway;
    const labels: CreateRunKey['labels'][] = [];
    const keys: Pick<CreateRunKey, 'models' | 'maxBudgetUsd' | 'messagesOnly'>[] = [];

    const deps = () => {
      const controller = new CostController({
        gateway,
        db: db.app,
        now: () => t.f.registry.now(),
      });
      return {
        ...t.runDeps,
        signer: transit,
        costController: {
          issueRunKey: controller.issueRunKey.bind(controller),
          issueToolKey: controller.issueToolKey.bind(controller),
          endRun: t.runDeps.costController.endRun,
          endRunKey: t.runDeps.costController.endRunKey,
        },
      };
    };

    beforeEach(async () => {
      t.setClock(T0);
      keys.length = 0;
      labels.length = 0;
      Object.assign(t.world, { base: BASE_1, models: [MODEL], instructions: AGENTS_MD });
      engine = await seedAgent(t.f.scope, t.f.users.a, {
        model: MODEL,
        instructionsSha256: sha256(AGENTS_MD),
        tools: ['file_editor', 'terminal'],
        adapter: 'provex-engine',
        runtimeImage: IMAGE,
      });
      await t.setConfig(`run:\n  agent_key: ${engine.key}\n`);
    });

    async function toRunning() {
      const intent = await atG4(t, 'medium');
      expect(await t.settleRuns(intent)).toEqual({ outcome: 'run_prepare' });
      return intent;
    }

    let refs = 0;
    const spend = (intentId: string, runId: string, costUsd: string) =>
      t.f.scope.costRecords.insertIfNew({
        projectId: t.f.target.projectId,
        intentId,
        runId,
        gate: 'G4',
        agent: engine.key,
        model: MODEL,
        providerType: 'self_hosted',
        inputTokens: 100,
        outputTokens: 10,
        cachedInputTokens: 0,
        costUsd,
        sourceRef: `engine-121-${String(++refs)}`,
        occurredAt: T0,
      });

    const contractOf = async (runId: string) =>
      (await t.f.scope.runContracts.getByRunId(runId))!
        .contract_json as unknown as EngineRunContract;

    it('gets a contract v6 with the image, model and instructions the register pins', async () => {
      const intent = await toRunning();
      const started = await startRun(t.f.scope, deps(), intent.id);
      if (!started.ok) throw new Error(started.reason);
      const contract = await contractOf(started.run.runId);
      expect(parseContract(runContractBytes(contract))).toEqual(contract);
      expect(contract).toMatchObject({
        schema_version: 6,
        intent_id: intent.id,
        base_sha: BASE_1,
        agent: {
          agent_id: engine.id,
          agent_version: '1.0.0',
          adapter: 'provex-engine',
          trust_tier: 'first_party',
          fingerprint_components: {
            runtime_image_digest: IMAGE.digest,
            model_ref: MODEL,
            instructions_sha256: sha256(AGENTS_MD),
            root_instructions_sha256: null,
            skills: [],
            tools: [],
          },
        },
        allowed_models: [MODEL],
      });
      // The Cost Controller read the models and the cap from the contract v6.
      expect(keys).toEqual([{ models: [MODEL], maxBudgetUsd: '2', messagesOnly: true }]);
      const project = (await t.f.scope.projects.getById(t.f.target.projectId))!;
      const tenant = (await db.app.system.getTenant(t.f.scope.tenantId))!;
      expect(labels).toEqual([
        {
          tenant: tenant.slug,
          project: project.slug,
          intent_id: intent.code,
          run_id: started.run.runId,
          gate: 'G4',
          agent: engine.key,
          data_class: contract.governance.data_class,
        },
      ]);
    });

    it('a budget increase at G5 starts from the cap of its contract v6 (#121, ADR-C06 section 4)', async () => {
      const clock = { now: () => t.f.registry.now() };
      const intent = await toRunning();
      const budget = (await t.reload(intent)).budget_usd;
      const first = await startRun(t.f.scope, deps(), intent.id);
      if (!first.ok) throw new Error(first.reason);
      const { runId } = first.run;
      const now = new Date();
      await t.f.scope.runs.claimForProvisioning(runId, now);
      await t.f.scope.runs.transition(runId, { from: ['provisioning'], to: 'running', now });
      await spend(intent.id, runId, '1.999999');
      const events = t.f.scope.runEvents;
      await events.append(runId, 'diff_stored', {
        sha256: SHA('d'),
        size_bytes: 120,
        changed_files: 2,
      });
      await events.append(runId, 'changes_checked', {
        changed_files: 2,
        out_of_scope: 0,
        instruction_files: 0,
        paths_sha256: SHA('a'),
      });
      await events.append(runId, 'secrets_scanned', {
        result: 'clean',
        findings: 0,
        rules: 'built_in',
      });
      await t.f.scope.runs.end(runId, {
        from: ['running'],
        to: 'stopped_budget',
        stopReason: 'max_budget',
        source: 'runner',
        now,
        finishedAt: now,
      });
      expect(await t.settleRuns(intent)).toEqual({ outcome: 'run_ended', runId });
      await finishRun(t.f.scope, deps(), intent.id, runId);
      await t.settleRuns(intent);
      const escalation = (await t.f.scope.escalations.listForIntent(intent.id)).at(-1)!;
      const by = { escalationId: escalation.id, actorId: t.f.users.a };
      await acknowledgeEscalation(t.f.scope, by, clock);
      await decideEscalation(
        t.f.scope,
        {
          ...by,
          decision: 'resume',
          actions: ['run_start', 'budget_increase'],
          budgetIncreaseUsd: '1.5',
        },
        clock,
      );
      expect(await t.settleRuns(intent)).toEqual({ outcome: 'run_prepare' });
      const raised = await t.reload(intent);
      expect(raised.run_budget_usd).toBe('3.500000');
      expect(toMicros(raised.budget_usd)).toBe(toMicros(budget) + 1_500_000n);

      // The intent goes on with a new run: its own contract, key and total.
      const second = await startRun(t.f.scope, deps(), intent.id);
      if (!second.ok) throw new Error(second.reason);
      expect(await contractOf(second.run.runId)).toMatchObject({
        schema_version: 6,
        max_budget_usd: '3.5',
      });
      expect(keys.map((key) => key.maxBudgetUsd)).toEqual(['2', '3.5']);
      await spend(intent.id, second.run.runId, '0.25');
      const costs = t.f.scope.costRecords;
      expect(await costs.totalForRun(runId)).toBe('1.999999');
      expect(await costs.totalForRun(second.run.runId)).toBe('0.250000');
      expect(await costs.totalForIntent(intent.id)).toBe('2.249999');
    });

    it('pins the repository root file in the fingerprint too', async () => {
      const root = { ref: 'AGENTS.md@v1', sha256: sha256(AGENTS_MD) };
      const agent = await seedAgent(t.f.scope, t.f.users.a, {
        model: MODEL,
        instructionsRef: 'apps/web/AGENTS.md@v1',
        instructionsSha256: sha256(AGENTS_MD),
        rootInstructions: root,
        tools: ['terminal'],
        adapter: 'provex-engine',
        runtimeImage: IMAGE,
      });
      await t.setConfig(`run:\n  agent_key: ${agent.key}\n`);
      t.world.paths = ['AGENTS.md', 'apps/web/AGENTS.md', 'apps/web/main.ts'];
      await t.f.scope.projects.update(t.f.target.projectId, { repo_path: 'apps/web' });
      try {
        const intent = await toRunning();
        const started = await startRun(t.f.scope, deps(), intent.id);
        if (!started.ok) throw new Error(started.reason);
        expect(await contractOf(started.run.runId)).toMatchObject({
          repo_path: 'apps/web',
          agent: { fingerprint_components: { root_instructions_sha256: root.sha256 } },
        });
      } finally {
        await t.f.scope.projects.update(t.f.target.projectId, { repo_path: '' });
        t.world.paths = ['AGENTS.md', 'src/main.ts'];
      }
    });

    it('a new image starts no run before it is approved, and then gives another fingerprint', async () => {
      const first = await startRun(t.f.scope, deps(), (await toRunning()).id);
      if (!first.ok) throw new Error(first.reason);
      await changeAgentStatus(t.f.scope, engine.key, { to: 'suspended', reason: 'replaced' });
      await updateAgent(t.f.scope, engine.key, { version: '1.1.0', runtimeImage: OTHER_IMAGE });

      const intent = await atG4(t, 'medium');
      expect(await t.settleRuns(intent)).toEqual({
        outcome: 'waiting',
        reason: 'g4_check',
        cause: 'agent_not_active',
      });
      expect(await startRun(t.f.scope, deps(), intent.id)).toMatchObject({ ok: false });
      expect(await t.f.scope.runs.listForIntent(intent.id)).toEqual([]);

      await changeAgentStatus(t.f.scope, engine.key, { to: 'active' });
      expect(await t.settleRuns(intent)).toEqual({ outcome: 'run_prepare' });
      const second = await startRun(t.f.scope, deps(), intent.id);
      if (!second.ok) throw new Error(second.reason);
      const [before, after] = [
        (await contractOf(first.run.runId)).agent,
        (await contractOf(second.run.runId)).agent,
      ];
      expect(after.agent_version).toBe('1.1.0');
      expect(after.fingerprint_components.runtime_image_digest).toBe(OTHER_IMAGE.digest);
      expect(after.fingerprint).not.toBe(before.fingerprint);
    });

    it('a decided G4 does not cover another image under the same version label', async () => {
      const intent = await toRunning();
      await changeAgentStatus(t.f.scope, engine.key, { to: 'suspended', reason: 'replaced' });
      await updateAgent(t.f.scope, engine.key, { version: '1.1.0', runtimeImage: OTHER_IMAGE });
      await updateAgent(t.f.scope, engine.key, { version: '1.0.0' });
      await changeAgentStatus(t.f.scope, engine.key, { to: 'active' });
      expect(await startRun(t.f.scope, deps(), intent.id)).toEqual({
        ok: false,
        reason: 'not_decided',
      });
    });

    it('a run whose contract v6 cannot be built fails G4, once, and starts when it can', async () => {
      // The gateway allows names that schema 6 does not take (`@`), even if the agent's own is fine.
      t.world.models = [MODEL, 'vertex/model@001'];
      const intent = await atG4(t, 'medium');
      const refused = { outcome: 'waiting', reason: 'g4_check', cause: 'engine_contract_invalid' };
      expect(await t.settleRuns(intent)).toEqual(refused);
      expect(await t.settleRuns(intent)).toEqual(refused);
      expect(await startRun(t.f.scope, deps(), intent.id)).toMatchObject({ ok: false });
      expect(await t.f.scope.runs.listForIntent(intent.id)).toEqual([]);
      const fails = (await t.g4Decisions(intent)).filter(([decision]) => decision === 'fail');
      expect(fails).toHaveLength(1);

      // I12: a contract v6 is valid for a day at most; the configuration allows more.
      t.world.models = [MODEL];
      const run = `run:\n  agent_key: ${engine.key}\n`;
      await t.setConfig(`${run}  contract_validity_minutes: 1441\n`);
      expect(await t.settleRuns(intent)).toEqual(refused);
      await t.setConfig(run);
      expect(await t.settleRuns(intent)).toEqual({ outcome: 'run_prepare' });
    });

    it('a decided run that schema 6 no longer takes goes back to G4 instead of trying again', async () => {
      const intent = await toRunning();
      await t.setConfig(`run:\n  agent_key: ${engine.key}\n  contract_validity_minutes: 1441\n`);
      expect(await startRun(t.f.scope, deps(), intent.id)).toEqual({
        ok: false,
        reason: 'not_ready',
      });
      expect(await t.settleRuns(intent)).toMatchObject({ cause: 'engine_contract_invalid' });
      expect(await t.f.scope.runs.listForIntent(intent.id)).toEqual([]);
    });

    it('a runner whose gateway applies no interceptor refuses it; after three contracts the intent pauses', async () => {
      const intent = await toRunning();
      let clock = T0.getTime();
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        const started = await startRun(t.f.scope, deps(), intent.id);
        if (!started.ok) throw new Error(started.reason);
        const row = (await t.f.scope.runContracts.getByRunId(started.run.runId))!;
        expect(
          await verifyRunContract(
            db.app,
            { contract: row.contract_json, signature: row.signature },
            { verifier: transit, now: () => new Date(clock) },
          ),
        ).toEqual({
          ok: false,
          reason: 'interceptor_not_enforceable',
          runId: started.run.runId,
        });
        clock += 16 * 60_000;
        t.setClock(new Date(clock));
        const next = await t.settleRuns(intent);
        if (attempt < 3) expect(next).toEqual({ outcome: 'run_prepare' });
        else expect(next).toMatchObject({ outcome: 'run_ended' });
      }
      const runs = await t.f.scope.runs.listForIntent(intent.id);
      expect(runs.map((r) => r.stop_reason)).toEqual(Array(3).fill('contract_expired'));
      await finishRun(t.f.scope, deps(), intent.id, runs.at(-1)!.id);
      expect(await t.reload(intent)).toMatchObject({ status: 'paused' });
      expect(await t.f.scope.escalations.listForIntent(intent.id)).toHaveLength(1);
    });
  });
});
