// #113, ADR-C06 on a live PostgreSQL: the worker's side issues a Run Contract v6 through the
// OpenBao Transit client, and the runner's side accepts it only as a shadow run until the
// interceptor chain can be enforced (#122, #125).
import crypto from 'node:crypto';
import fs from 'node:fs';

import { createSimplePolicyEngine } from '@provex/adapter-policy-simple';
import { parseEnvelope } from '@provex/contracts';
import { canonicalJson, loadProjectConfig } from '@provex/config';
import type { ChangeFlag } from '@provex/platform-contracts';
import { OpenBaoClient, type TransitKey } from '@provex/secrets';
import { sql } from 'kysely';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { parseTenantId } from '../../../packages/core/src/db/tenant-id.js';
import type { TenantScope } from '../../../packages/core/src/db/tenant-scope.js';
import { Registry } from '../../../packages/core/src/registry/registry.js';
import {
  issueEngineRunContract,
  runContractBytes,
  runContractEnvelopeBytes,
  verifyRunContract,
  type EngineRunContract,
  type IssueEngineRunContract,
  type VerifyDeps,
} from '../../../packages/core/src/run-contract/index.js';
import { credentialFiles, StubOpenBao } from '../../secrets/stub-openbao.js';
import { seedAgent } from '../agent-seed.js';
import { createTestDatabase, describeDb, type TestDatabase } from './helpers.js';

const NOW = new Date('2027-01-01T08:00:00.000Z');
const SHA = (c: string) => c.repeat(64);
const MODEL = 'anthropic/claude-haiku-4-5-20251001';
const GRANT = {
  tool_key: 'docs',
  tool_version: '1.0.0',
  transport: 'http' as const,
  image_digest: `sha256:${SHA('f')}`,
  permissions: ['read_documents' as const],
  call_rules_sha256: SHA('a'),
  backing_services: [],
  max_calls: 10,
};

const registry = new Registry({
  policyFactory: (config) => createSimplePolicyEngine({ config }),
  now: () => NOW,
});

interface Seeded {
  readonly scope: TenantScope;
  readonly input: IssueEngineRunContract;
}

describeDb('#113: Run Contract v6 on PostgreSQL', () => {
  let t: TestDatabase;
  let stub: StubOpenBao;
  let files: ReturnType<typeof credentialFiles>;
  let client: OpenBaoClient;
  let key: TransitKey;
  let tenants = 0;

  beforeAll(async () => {
    t = await createTestDatabase();
    stub = await StubOpenBao.start();
    files = credentialFiles();
    client = new OpenBaoClient({
      address: stub.address,
      allowPlaintext: true,
      roleIdFile: files.roleIdFile,
      secretIdFile: files.secretIdFile,
    });
    key = client.transit();
  }, 60_000);

  afterAll(async () => {
    await client?.close();
    await stub?.stop();
    if (files) fs.rmSync(files.dir, { recursive: true, force: true });
    await t?.drop();
  });

  async function seed(
    changeFlags: ChangeFlag[] = [],
    riskTier: 'low' | 'high' = 'low',
  ): Promise<Seeded> {
    const slug = `engine-${String(++tenants)}`;
    const tenant = await t.app.system.createTenant({ slug, name: slug });
    const scope = t.app.forTenant(parseTenantId(tenant.id));
    const project = await scope.projects.create({
      slug: 'shop',
      name: 'Shop',
      git_provider: 'github',
      repo_full_name: 'org/pilot-order-inventory',
    });
    await scope.projects.update(project.id, { repo_path: 'apps/web' });
    const personA = (await scope.users.create({ display_name: 'a', email: 'a@example.com' })).id;
    const intent = await registry.createIntent(scope, {
      projectId: project.id,
      title: 'Add Japanese labels',
      createdBy: personA,
      riskTier,
      dataClass: 'internal',
    });
    const plan = await registry.submitPlan(scope, intent.id, {
      plannedFiles: ['apps/web/src/products/**'],
      planSha256: SHA('b'),
      actorType: 'human',
      actorId: personA,
      changeFlags,
    });
    const tools = ['git', 'editor', 'tool:docs'];
    const agent = await seedAgent(scope, personA, { version: '1.4.0', tools: ['git', 'editor'] });
    return {
      scope,
      input: {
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
          modelRef: MODEL,
        },
        planTools: ['editor', 'git'],
        toolGrants: [],
        autonomyLevel: 'L2',
        maxBudgetUsd: '2',
        maxIterations: 40,
        maxDurationMin: 60,
        allowedModels: [MODEL],
        egressAllowlist: ['litellm:4000'],
        triggeredBy: null,
      },
    };
  }

  const issue = (s: Seeded, extra: Partial<IssueEngineRunContract> = {}) =>
    issueEngineRunContract(
      s.scope,
      { ...s.input, ...extra },
      { signer: key, registry, now: () => NOW },
    );
  /** Signs and stores a contract as it stands, for a new run: what a faulty issuer would do. */
  async function signed(s: Seeded, changed: EngineRunContract) {
    const contract = { ...changed, run_id: crypto.randomUUID() };
    const bytes = runContractBytes(contract);
    const { signature, keyVersion } = await key.sign(bytes);
    await s.scope.runContracts.store({
      contract,
      contractSha256: crypto.createHash('sha256').update(bytes).digest('hex'),
      signature,
      keyVersion,
      triggeredBy: null,
    });
    return { contract, signature };
  }
  const verify = (envelope: unknown, deps: Partial<VerifyDeps> = {}) =>
    verifyRunContract(t.app, envelope, { verifier: key, now: () => NOW, ...deps });

  it('signs through Transit, stores the contract with its run, and takes the policy in force', async () => {
    const s = await seed(['payment']);
    const { envelope, run, contractSha256 } = await issue(s);
    const { contract, signature } = envelope;
    expect(await key.verify(runContractBytes(contract), signature)).toBe(true);
    expect(parseEnvelope(runContractEnvelopeBytes(envelope))).toEqual(envelope);
    const defaults = loadProjectConfig('');
    expect(contract).toMatchObject({
      schema_version: 6,
      repo_path: 'apps/web',
      governance: { policy_sha256: defaults.ok && defaults.configHash },
    });
    // The change flag of the plan asks for two people at G7.
    expect(contract.governance.action_modes).toContainEqual({
      action: 'merge',
      mode: 'dual',
      block_window_min: null,
    });
    expect(run).toMatchObject({
      id: contract.run_id,
      status: 'queued',
      agent_id: s.input.agent.id,
      agent_version: '1.4.0',
    });
    // The runner reads the envelope back from jsonb, with another order of keys.
    const row = (await s.scope.runContracts.getByRunId(run.id))!;
    expect(row.contract_sha256).toBe(contractSha256);
    expect(runContractBytes(row.contract_json as unknown as EngineRunContract)).toEqual(
      runContractBytes(contract),
    );
    const second = await issue(s);
    expect(second.envelope.contract.correlation_id).not.toBe(contract.correlation_id);
  });

  it('refuses the empty chain unless the caller says it is a shadow run', async () => {
    const s = await seed();
    const { envelope, run } = await issue(s);
    expect(await verify(envelope)).toEqual({
      ok: false,
      reason: 'interceptor_not_enforceable',
      runId: run.id,
    });
    expect((await s.scope.runEvents.list(run.id)).at(-1)).toMatchObject({
      event_type: 'contract_rejected',
      payload: { reason: 'interceptor_not_enforceable' },
    });
    expect(await verify(envelope, { shadowRun: true })).toMatchObject({
      ok: true,
      contract: { schema_version: 6 },
      run: { id: run.id },
    });
  });

  it('accepts a chain only when the runner can enforce all of it, shadow or not', async () => {
    const s = await seed();
    const { envelope } = await issue(s);
    const interceptors: EngineRunContract['interceptors'] = [
      {
        interceptor_key: 'residency',
        interceptor_version: '1.0.0',
        sha256: SHA('d'),
        hook: 'pre_llm',
        order: 0,
        on_failure: 'fail_closed',
        timeout_ms: 300,
      },
    ];
    // Issued with a chain, as #122 will do.
    const chained = await signed(s, { ...envelope.contract, interceptors });
    const refused = { ok: false, reason: 'interceptor_not_enforceable' };
    expect(await verify(chained)).toMatchObject(refused);
    expect(await verify(chained, { shadowRun: true })).toMatchObject(refused);
    const seen: unknown[] = [];
    expect(
      await verify(chained, {
        interceptorsEnforceable: (chain) => {
          seen.push(chain);
          return true;
        },
      }),
    ).toMatchObject({ ok: true });
    expect(seen).toEqual([interceptors]);
  });

  it('records a refusal of a contract the platform signed, also before the stored one is compared', async () => {
    const s = await seed();
    const { contract } = (await issue(s)).envelope;
    const { agent } = contract;
    const refusals = [
      ['fingerprint_mismatch', { ...contract, agent: { ...agent, fingerprint: SHA('0') } }],
      ['malformed', { ...contract, allowed_tools: ['git', 'editor'] }],
      ['mismatch', { ...contract, agent: { ...agent, adapter: 'openhands' as const } }],
    ] as const;
    for (const [reason, changed] of refusals) {
      const envelope = await signed(s, structuredClone(changed) as EngineRunContract);
      const runId = envelope.contract.run_id;
      expect(await verify(envelope, { shadowRun: true })).toEqual({ ok: false, reason, runId });
      expect((await s.scope.runEvents.list(runId)).at(-1)).toMatchObject({
        event_type: 'contract_rejected',
        payload: { reason },
      });
    }
  });

  it('records nothing at a run whose stored contract is another one', async () => {
    const s = await seed();
    const { envelope, run } = await issue(s);
    const contract = { ...envelope.contract, schema_version: 7 };
    const { signature } = await key.sign(new Uint8Array(Buffer.from(canonicalJson(contract))));
    expect(await verify({ contract, signature })).toEqual({
      ok: false,
      reason: 'schema_unsupported',
    });
    const types = (await s.scope.runEvents.list(run.id)).map((event) => event.event_type);
    expect(types).toEqual(['contract_issued']);
  });

  it('refuses a contract that differs from the stored one, and an expired one', async () => {
    const s = await seed();
    const { envelope } = await issue(s);
    const contract = { ...envelope.contract, max_iterations: 41 };
    const { signature } = await key.sign(runContractBytes(contract));
    expect(await verify({ contract, signature }, { shadowRun: true })).toMatchObject({
      ok: false,
      reason: 'mismatch',
    });
    const later = () => new Date(Date.parse(envelope.contract.expires_at));
    expect(await verify(envelope, { shadowRun: true, now: later })).toMatchObject({
      ok: false,
      reason: 'expired',
    });
  });

  it('never opens search_knowledge, which this platform cannot enforce', async () => {
    const s = await seed();
    const { contract } = (
      await issue(s, { planTools: ['editor', 'git', 'tool:docs'], toolGrants: [GRANT] })
    ).envelope;
    const [grant] = contract.tool_grants;
    const envelope = await signed(s, {
      ...contract,
      tool_grants: [{ ...grant!, permissions: ['search_knowledge'] }],
      knowledge: {
        collections: [
          { collection_id: crypto.randomUUID(), index_version: 1, embedding_model: 'bge-m3' },
        ],
        max_results: 8,
      },
    });
    expect(
      await verify(envelope, { shadowRun: true, toolGrantsEnforceable: () => true }),
    ).toMatchObject({ ok: false, reason: 'tool_not_enforceable' });
  });

  it('refuses a register tool first, and a run that already started', async () => {
    const s = await seed();
    const granted = await issue(s, {
      planTools: ['editor', 'git', 'tool:docs'],
      toolGrants: [GRANT],
    });
    expect(await verify(granted.envelope, { shadowRun: true })).toMatchObject({
      ok: false,
      reason: 'tool_not_enforceable',
    });
    const { envelope, run } = await issue(s);
    await sql`UPDATE runs SET status = 'provisioning' WHERE tenant_id = ${s.scope.tenantId}
      AND id = ${run.id}`.execute(t.appAs(s.scope.tenantId));
    expect(await verify(envelope, { shadowRun: true })).toMatchObject({
      ok: false,
      reason: 'run_not_startable',
    });
  });

  it('refuses what the older contracts refuse: plan not the latest, autonomy above the intent', async () => {
    const s = await seed();
    await expect(issue(s, { planId: crypto.randomUUID() })).rejects.toMatchObject({
      code: 'plan_not_latest',
    });
    await expect(issue(s, { maxBudgetUsd: '0' })).rejects.toMatchObject({
      code: 'invalid_input',
      field: '/max_budget_usd',
    });
    // An intent of high risk allows L1 at most.
    const high = await seed([], 'high');
    await expect(issue(high)).rejects.toMatchObject({ code: 'autonomy_above_intent' });
    const proposal = await issue(high, { autonomyLevel: 'L1' });
    expect(proposal.envelope.contract.governance.action_modes).toContainEqual({
      action: 'push_branch',
      mode: 'forbidden',
      block_window_min: null,
    });
  });
});
