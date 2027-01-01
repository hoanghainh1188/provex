// Issue #149: the LiteLLM version of docker-compose.yml starts on the database of the version
// before it, and keeps the run keys, the tenant budget and the spend (design/ADR-M24). Needs
// Docker. Skipped unless SDLC_LITELLM_TEST=1. Run with: pnpm test:litellm
//
// Only LiteLLM and PostgreSQL, in containers and a network of their own, with a mocked model answer.
// The keys are THROW-AWAY TEST KEYS: never printed, never in an assertion message. The OpenBao
// sidecar is the subject of litellm-live.test.ts; `pnpm test:upgrade` upgrades the whole platform,
// between two release tags.
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import path from 'node:path';

import { LiteLLMGateway, LiteLLMKeySpendReader } from '@provex/adapter-model-litellm';
import type { CostLabels, SpendRecord, VirtualKey } from '@provex/platform-contracts';
import { Redacted } from '@provex/secrets';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { loadCompose, root } from '../../deploy/compose';

const enabled = process.env.SDLC_LITELLM_TEST === '1';
const TIMEOUT_MS = 8 * 60 * 1000;
/** The version the platform ran before. On the next upgrade: the one docker-compose.yml leaves. */
const PREVIOUS_IMAGE =
  'ghcr.io/berriai/litellm:v1.106.6@sha256:37e2dafb088a7723beb998590682957386dfc83ffea1848486f8e0e5cfac0b06';
const CONFIG = path.join(root, 'platform/tests/integration/litellm/upgrade.config.yaml');
const START = path.join(root, 'platform/deploy/litellm/start.sh');
const MODEL = 'mock-model';
const TENANT = 'upgrade';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface Team {
  readonly spend: number;
  readonly max_budget: number;
  readonly budget_duration: string;
  readonly budget_reset_at: string;
}

/** The image of a service in docker-compose.yml. */
function imageOf(service: string): string {
  const image = loadCompose().services[service]?.image;
  if (!image) throw new Error(`${service} has no image in docker-compose.yml`);
  return image;
}

describe.skipIf(!enabled)('LiteLLM upgrade on an existing database (live)', () => {
  const name = `sdlclitup${process.pid}`;
  const litellm = `${name}-litellm`;
  const postgres = `${name}-postgres`;
  const masterKey = `sk-it-master-${crypto.randomBytes(16).toString('hex')}`;
  const secrets = {
    LITELLM_MASTER_KEY: masterKey,
    LITELLM_SALT_KEY: `sk-it-salt-${crypto.randomBytes(16).toString('hex')}`,
  };
  const from = new Date(Date.now() - 60_000);

  let baseUrl = '';
  let gateway: LiteLLMGateway;
  const runKeyRunId = crypto.randomUUID();
  let runKey: VirtualKey;
  let usedUpKey: VirtualKey;
  let recordsBefore: readonly SpendRecord[] = [];
  let tenant: { readonly tenantGroupId: string };
  let teamBefore: Team;
  let migrationsBefore = 0;

  function docker(...args: string[]): string {
    const r = spawnSync('docker', args, {
      encoding: 'utf8',
      env: { ...process.env, ...secrets },
    });
    // The output is left out: it can quote a container's environment.
    if (r.status !== 0) throw new Error(`docker ${args[0]} failed (exit ${String(r.status)})`);
    return r.stdout.trim();
  }

  async function until(what: string, check: () => Promise<boolean>): Promise<void> {
    for (let i = 0; i < 120; i++) {
      if (await check().catch(() => false)) return;
      await sleep(1000);
    }
    throw new Error(`timed out: ${what}`);
  }

  /** Replaces LiteLLM by `image`, on the same database, started by start.sh as in Compose. */
  async function start(image: string, user?: string): Promise<void> {
    spawnSync('docker', ['rm', '-f', litellm]);
    docker(
      ...['run', '-d', '--name', litellm, '--network', name, '-p', '127.0.0.1::4000'],
      ...['-v', `${CONFIG}:/app/config.yaml:ro`, '-v', `${START}:/sdlc/start.sh:ro`],
      ...['--entrypoint', 'sh', ...(user ? ['--user', user] : [])],
      ...['-e', `DATABASE_URL=postgresql://litellm:it@${postgres}:5432/litellm`],
      ...['-e', 'LITELLM_MASTER_KEY', '-e', 'LITELLM_SALT_KEY'],
      ...[image, '/sdlc/start.sh', '--port', '4000', '--telemetry', 'False'],
    );
    baseUrl = `http://${docker('port', litellm, '4000/tcp').split('\n')[0]!}`;
    gateway = new LiteLLMGateway({ baseUrl, masterKey: new Redacted(masterKey) });
    await until('LiteLLM is ready', async () => {
      const response = await fetch(`${baseUrl}/health/readiness`);
      return response.ok && ((await response.json()) as { db?: unknown }).db === 'connected';
    });
  }

  async function chat(key: VirtualKey): Promise<{ status: number; type: unknown }> {
    const response = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${key.key.reveal()}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ model: MODEL, messages: [{ role: 'user', content: 'hi' }] }),
    });
    const body = (await response.json()) as { error?: { type?: unknown } };
    return { status: response.status, type: body.error?.type };
  }

  async function createKey(runId: string, maxBudgetUsd: string): Promise<VirtualKey> {
    const labels: CostLabels = {
      tenant: TENANT,
      project: 'it',
      intent_id: 'INT-2027-0001',
      run_id: runId,
      gate: 'G4',
      agent: 'coder-openhands',
      data_class: 'internal',
    };
    tenant = await gateway.ensureTenantBudget({
      tenantSlug: TENANT,
      monthlyBudgetUsd: '100',
    });
    return gateway.createRunKey({
      runId,
      labels,
      maxBudgetUsd,
      models: [MODEL],
      durationMinutes: 60,
      tenantGroupId: tenant.tenantGroupId,
    });
  }

  const spend = async () => {
    const page = await gateway.listSpend({ from, to: new Date(Date.now() + 60_000) });
    expect(page.unreadable).toBe(0);
    return page.records;
  };

  /** The tenant's team: its budget, its period and what it has spent. */
  async function team(): Promise<Team> {
    const { tenantGroupId } = tenant;
    const response = await fetch(`${baseUrl}/team/info?team_id=${tenantGroupId}`, {
      headers: { authorization: `Bearer ${masterKey}` },
    });
    if (!response.ok) throw new Error(`/team/info: HTTP ${response.status}`);
    const { team_info: info } = (await response.json()) as { team_info: Team };
    const { spend, max_budget, budget_duration, budget_reset_at } = info;
    return { spend, max_budget, budget_duration, budget_reset_at };
  }

  /** The number of migrations in LiteLLM's database that match `where`. */
  function migrations(where: string): number {
    const sql = `select count(*) from _prisma_migrations where ${where}`;
    return Number(docker('exec', postgres, 'psql', '-U', 'litellm', '-At', '-c', sql));
  }

  beforeAll(async () => {
    docker('network', 'create', name);
    docker(
      ...[
        'run',
        '-d',
        '--name',
        postgres,
        '--network',
        name,
        '--tmpfs',
        '/var/lib/postgresql/data',
      ],
      ...['-e', 'POSTGRES_USER=litellm', '-e', 'POSTGRES_PASSWORD=it', '-e', 'POSTGRES_DB=litellm'],
      imageOf('postgres'),
    );
    // Over TCP: the server of the image's first-start set-up listens on its socket only.
    await until('PostgreSQL is ready', () => {
      const ready = ['exec', postgres, 'pg_isready', '-h', '127.0.0.1', '-U', 'litellm'];
      return Promise.resolve(spawnSync('docker', ready).status === 0);
    });

    await start(PREVIOUS_IMAGE);
    runKey = await createKey(runKeyRunId, '50');
    usedUpKey = await createKey(crypto.randomUUID(), '0.001');
    expect((await chat(runKey)).status).toBe(200);
    expect((await chat(usedUpKey)).status).toBe(200);
    // LiteLLM writes spend in batches: wait for the rows, the keys' own spend and the team's.
    await until('the spend is stored', async () => {
      recordsBefore = await spend();
      const spent = await Promise.all([runKey, usedUpKey].map((k) => gateway.getSpend(k.keyId)));
      const stored = spent.every((s) => Number(s.spendUsd) > 0) && (await team()).spend > 0;
      return recordsBefore.length === 2 && stored;
    });

    teamBefore = await team();
    migrationsBefore = migrations('finished_at is not null');

    // As the user of docker-compose.yml: the migrations must not need more rights than it has.
    const { user } = loadCompose().services.litellm!;
    expect(user).toBeDefined();
    await start(imageOf('litellm'), user);
  }, TIMEOUT_MS);

  afterAll(() => {
    spawnSync('docker', ['rm', '-f', litellm, postgres]);
    spawnSync('docker', ['network', 'rm', name]);
  }, TIMEOUT_MS);

  it('docker-compose.yml runs another version than the one before', () => {
    const version = (image: string) => /:(v[\d.]+)/.exec(image)?.[1];
    expect(version(imageOf('litellm'))).toBeDefined();
    expect(version(imageOf('litellm'))).not.toBe(version(PREVIOUS_IMAGE));
  });

  it('applied its new migrations, and left none open', () => {
    expect(migrations('finished_at is null')).toBe(0);
    expect(migrations('finished_at is not null')).toBeGreaterThan(migrationsBefore);
  });

  it('keeps the budget of the tenant, its period and what it has spent', async () => {
    expect(teamBefore.max_budget).toBe(100);
    expect(await team()).toEqual(teamBefore);
  });

  it('keeps the spend records with their labels, for the cost sync', async () => {
    expect(await spend()).toEqual(recordsBefore);
    expect(recordsBefore.map((r) => r.labels.tenant)).toEqual([TENANT, TENANT]);
  });

  it('a key from before still blocks when its budget is used up', async () => {
    expect(await chat(usedUpKey)).toEqual({ status: 422, type: 'budget_exceeded' });
  });

  it('a run key from before still works, with its cap, and its new spend is added', async () => {
    const reader = new LiteLLMKeySpendReader({ baseUrl });
    const before = await reader.readOwnSpend(runKey.key);
    expect(before.maxBudgetUsd).toBe('50');
    expect(Number(before.spendUsd)).toBeGreaterThan(0);
    expect((await chat(runKey)).status).toBe(200);
    // Of this key's run only: LiteLLM also writes a row for the refused call above.
    const calls = async () => (await spend()).filter((r) => r.labels.run_id === runKeyRunId);
    await until('the new call is recorded', async () => (await calls()).length === 2);
  }, 180_000);

  it('revokes a key from before', async () => {
    await gateway.revokeKey(runKey.keyId);
    expect((await chat(runKey)).status).toBe(401);
  });
});
