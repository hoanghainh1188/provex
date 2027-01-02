// Run Events v1 of ProvEx Engine runs (issue #118, design/ADR-C05 D6, D-05 section 6.4). Append-only.
// Every write holds the row lock of the run, so a `seq` is given once and nothing follows
// `run_ended`.
import { randomUUID } from 'node:crypto';

import { canonicalJson } from '@provex/config';
import { parseEvent, type RunEvent } from '@provex/contracts';
import { FINAL_RUN_STATUSES } from '@provex/platform-contracts';
import type { Kysely } from 'kysely';

import {
  acceptedEvent,
  acceptEngineEvents,
  RunEventsRefused,
  type AcceptedEvent,
  type ExpectedRun,
} from '../../run-events/engine-events.js';
import type { InterceptorEvent } from '../../interceptors/types.js';
import { DbError } from '../errors.js';
import type { Database, RunEventV1Row } from '../schema.js';
import { isUuid, type TenantId } from '../tenant-id.js';
import { TenantRepository } from './base.js';

/**
 * What the platform itself writes: that the engine is lost, how the run ended, and what the
 * interceptors of the gateway did.
 */
type PlatformEvent = Extract<
  RunEvent,
  { type: 'agent_failed' | 'run_ended' | 'interceptor_decided' | 'interceptor_failed' }
>;
export type PlatformEventSource = PlatformEvent['source'] & ('runner' | 'control' | 'interceptor');

function eventsOf(db: Kysely<Database>, tenantId: TenantId, runId: string) {
  return db
    .selectFrom('run_events_v1')
    .selectAll()
    .where('tenant_id', '=', tenantId)
    .where('run_id', '=', runId)
    .orderBy('source')
    .orderBy('seq')
    .execute();
}

const INSERT_ROWS = 1_000;

async function insert(
  db: Kysely<Database>,
  tenantId: TenantId,
  events: readonly AcceptedEvent[],
): Promise<void> {
  // One statement takes at most 65,535 values, and the queue of a lost engine can be long.
  if (events.length > INSERT_ROWS) {
    await insert(db, tenantId, events.slice(0, INSERT_ROWS));
    return insert(db, tenantId, events.slice(INSERT_ROWS));
  }
  if (events.length === 0) return;
  await db
    .insertInto('run_events_v1')
    .values(
      events.map(({ event, event_sha256 }) => ({
        tenant_id: tenantId,
        run_id: event.run_id,
        event_id: event.event_id,
        correlation_id: event.correlation_id,
        source: event.source,
        seq: event.seq,
        event_type: event.type,
        occurred_at: new Date(event.occurred_at),
        payload: canonicalJson(event.payload),
        event_sha256,
      })),
    )
    .execute();
}

/** The identity the events of a run carry. Undefined for a run without a Run Contract v6. */
async function engineRun(
  db: Kysely<Database>,
  tenantId: TenantId,
  runId: string,
): Promise<ExpectedRun | undefined> {
  const row = await db
    .selectFrom('run_contracts')
    .select('contract_json')
    .where('tenant_id', '=', tenantId)
    .where('run_id', '=', runId)
    .executeTakeFirst();
  const contract = row?.contract_json as
    { schema_version?: unknown; correlation_id?: unknown } | undefined;
  if (contract?.schema_version !== 6 || typeof contract.correlation_id !== 'string') {
    return undefined;
  }
  return { runId, tenantId, correlationId: contract.correlation_id };
}

/**
 * Appends one event of the platform. The caller holds the row lock of the run. Does nothing for a
 * run without a Run Contract v6: its events have no correlation ID.
 */
export async function appendPlatformEvent(
  db: Kysely<Database>,
  tenantId: TenantId,
  runId: string,
  source: PlatformEventSource,
  body: Pick<PlatformEvent, 'type' | 'payload'>,
  now: Date,
): Promise<void> {
  const run = await engineRun(db, tenantId, runId);
  if (run === undefined) return;
  const last = await db
    .selectFrom('run_events_v1')
    .select((eb) => eb.fn.max('seq').as('seq'))
    .where('tenant_id', '=', tenantId)
    .where('run_id', '=', runId)
    .where('source', '=', source)
    .executeTakeFirst();
  const event = parseEvent(
    JSON.stringify({
      event_schema: 1,
      event_id: randomUUID(),
      run_id: runId,
      tenant_id: tenantId,
      correlation_id: run.correlationId,
      seq: (last?.seq ?? 0) + 1,
      type: body.type,
      source,
      occurred_at: now.toISOString(),
      payload: body.payload,
    }),
  );
  await insert(db, tenantId, [acceptedEvent(event)]);
}

export class RunEventV1Repository extends TenantRepository {
  /** Events of one run, by source and `seq`. */
  list(runId: string): Promise<RunEventV1Row[]> {
    if (!isUuid(runId)) return Promise.resolve([]);
    return this.run(eventsOf(this.db, this.tenantId, runId));
  }

  /** The correlation ID of a ProvEx Engine run; undefined for any other run. */
  async correlationId(runId: string): Promise<string | undefined> {
    if (!isUuid(runId)) return undefined;
    return (await this.run(engineRun(this.db, this.tenantId, runId)))?.correlationId;
  }

  /**
   * Stores events of the engine, as JSON documents in the order it sent them: all of them or, with
   * `RunEventsRefused`, none. Any other error means the database failed: nothing is stored, and the
   * same events can be sent again.
   */
  async receive(runId: string, documents: readonly string[]): Promise<RunEventV1Row[]> {
    if (!isUuid(runId)) throw new DbError('invalid_value', 'runId must be a UUID');
    try {
      return await this.run(
        this.transactional(async (db) => {
          const open = await this.#lockOpenRun(db, runId);
          const run = await engineRun(db, this.tenantId, runId);
          if (run === undefined) throw new DbError('invalid_value', 'the run has no contract v6');
          if (!open) throw new RunEventsRefused('run_over', documents.length);
          const stored = await eventsOf(db, this.tenantId, runId);
          const events = acceptEngineEvents(documents, run, stored);
          await insert(db, this.tenantId, events);
          return eventsOf(db, this.tenantId, runId);
        }),
      );
    } catch (error) {
      // The schema and the CHECK of the table disagree: sending it again never helps.
      if (error instanceof DbError && error.code === 'invalid_value' && error.cause) {
        throw new RunEventsRefused('invalid_event', documents.length);
      }
      throw error;
    }
  }

  /** The runner lost the engine (ADR-C05 D7). Does nothing when the run is over. */
  async recordEngineLost(runId: string, now: Date): Promise<void> {
    if (!isUuid(runId)) return;
    await this.run(
      this.transactional(async (db) => {
        if (!(await this.#lockOpenRun(db, runId))) return;
        await appendPlatformEvent(
          db,
          this.tenantId,
          runId,
          'runner',
          { type: 'agent_failed', payload: { reason: 'engine_lost' } },
          now,
        );
      }),
    );
  }

  /**
   * Stores what the interceptors did in one model call, in their order (ADR-C08 D9). False, with
   * nothing stored, when the run is over: the call must not go on.
   */
  async recordInterceptors(
    runId: string,
    events: readonly InterceptorEvent[],
    now: Date,
  ): Promise<boolean> {
    if (!isUuid(runId)) return false;
    return this.run(
      this.transactional(async (db) => {
        if (!(await this.#lockOpenRun(db, runId))) return false;
        for (const event of events) {
          await appendPlatformEvent(db, this.tenantId, runId, 'interceptor', event, now);
        }
        return true;
      }),
    );
  }

  /** Locks the run until the transaction ends. False when it is unknown or has ended. */
  async #lockOpenRun(db: Kysely<Database>, runId: string): Promise<boolean> {
    const run = await db
      .selectFrom('runs')
      .select('status')
      .where('tenant_id', '=', this.tenantId)
      .where('id', '=', runId)
      .forUpdate()
      .executeTakeFirst();
    return run !== undefined && !(FINAL_RUN_STATUSES as readonly string[]).includes(run.status);
  }
}
