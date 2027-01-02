// Agent runs (design/D-05 section 6.4). Runs are created with their Run Contract
// (`RunContractRepository.store`); state changes belong to the runner and the worker (C04, C07,
// C11). The database refuses any change once the status is final (ADR-M22).
import {
  FINAL_RUN_STATUSES,
  type FinalRunStatus,
  type RunStatus,
} from '@provex/platform-contracts';
import { sql } from 'kysely';

import { runEndStatus } from '../../run-events/engine-events.js';
import { DbError } from '../errors.js';
import type { Run } from '../schema.js';
import { isUuid } from '../tenant-id.js';
import { TenantRepository } from './base.js';
import { appendPlatformEvent, type PlatformEventSource } from './run-events-v1.js';

type OpenRunStatus = Exclude<RunStatus, FinalRunStatus>;

const isFinal = (status: RunStatus): boolean =>
  (FINAL_RUN_STATUSES as readonly string[]).includes(status);

export class RunRepository extends TenantRepository {
  getById(id: string): Promise<Run | undefined> {
    if (!isUuid(id)) return Promise.resolve(undefined);
    return this.run(
      this.db
        .selectFrom('runs')
        .selectAll()
        .where('tenant_id', '=', this.tenantId)
        .where('id', '=', id)
        .executeTakeFirst(),
    );
  }

  /**
   * Claims a `queued` run for provisioning with **one conditional update** (QUESTIONS #35,
   * ADR-M25): `queued → provisioning` only when the run is still `queued`. Returns false when no
   * row changed (the run is unknown, or another runner already claimed it), so one Run Contract
   * starts at most one sandbox.
   */
  async claimForProvisioning(id: string, now: Date): Promise<boolean> {
    if (!isUuid(id)) return false;
    const result = await this.run(
      this.db
        .updateTable('runs')
        .set({ status: 'provisioning', updated_at: now })
        .where('tenant_id', '=', this.tenantId)
        .where('id', '=', id)
        .where('status', '=', 'queued')
        .executeTakeFirst(),
    );
    return result.numUpdatedRows === 1n;
  }

  /**
   * Moves a run from one of `from` to `to` with one conditional update (C04, ADR-M25 §2.8), and
   * sets the given state columns. Returns false when the run is not in `from` any more (another
   * process moved it first). Never to a final status: `end` does that.
   */
  async transition(
    id: string,
    change: {
      readonly from: readonly RunStatus[];
      readonly to: OpenRunStatus;
      readonly now: Date;
      readonly startedAt?: Date;
      /** Agent steps completed (C05). */
      readonly iterations?: number;
      /** The person who used the kill switch (C11); only with `stopping`. */
      readonly killedBy?: string;
    },
  ): Promise<boolean> {
    if (!isUuid(id) || change.from.length === 0) return false;
    if (isFinal(change.to)) throw new DbError('invalid_value', `use end() for ${change.to}`);
    const result = await this.run(
      this.db
        .updateTable('runs')
        .set({
          status: change.to,
          updated_at: change.now,
          ...(change.startedAt === undefined ? {} : { started_at: change.startedAt }),
          ...(change.iterations === undefined ? {} : { iterations: change.iterations }),
          ...(change.killedBy === undefined ? {} : { killed_by: change.killedBy }),
        })
        .where('tenant_id', '=', this.tenantId)
        .where('id', '=', id)
        .where('status', 'in', change.from)
        .executeTakeFirst(),
    );
    return result.numUpdatedRows === 1n;
  }

  /**
   * Ends a run, the only way to a final status (C11, ADR-M42 §2.2; #118, ADR-C05 D6): from one of
   * `from` to `to`, **or**, when the kill switch moved it to `stopping` meanwhile, to
   * `stopped_killed` / `killed`, in **one** conditional update, so a kill that lands between a
   * writer's read and its update never leaves the run in `stopping`. An empty `from` ends only a
   * run being killed. From `queued` alone, `stopping` is left alone: a queued run has no runner,
   * so `stopping` means that a runner took the run meanwhile and will end it.
   *
   * The same transaction writes the Run Event `run_ended` of a ProvEx Engine run, from `source`:
   * `runner` while it holds the run, else `control`.
   *
   * Returns the status the run now has, or undefined when it was in neither (another writer ended
   * it first). `stopReason` (a code) and `to` do not apply to a run being killed.
   */
  async end(
    id: string,
    change: {
      readonly from: readonly Exclude<OpenRunStatus, 'stopping'>[];
      readonly to: FinalRunStatus;
      readonly source: PlatformEventSource;
      readonly now: Date;
      readonly stopReason?: string;
      readonly finishedAt?: Date;
      readonly iterations?: number;
      /** The person who used the kill switch on a `queued` run (C11). */
      readonly killedBy?: string;
    },
  ): Promise<FinalRunStatus | undefined> {
    if (!isUuid(id)) return undefined;
    const onlyQueued = change.from.length > 0 && change.from.every((s) => s === 'queued');
    const from: RunStatus[] = onlyQueued ? ['queued'] : [...change.from, 'stopping'];
    const killed = sql<boolean>`status = 'stopping'`;
    return this.run(
      this.transactional(async (db) => {
        const row = await db
          .updateTable('runs')
          .set({
            status: sql`CASE WHEN ${killed} THEN 'stopped_killed'::run_status ELSE ${change.to}::run_status END`,
            stop_reason: sql`CASE WHEN ${killed} THEN 'killed'
            ELSE COALESCE(${change.stopReason ?? null}::text, stop_reason) END`,
            finished_at: sql`CASE WHEN ${killed} THEN ${change.finishedAt ?? change.now}::timestamptz
            ELSE COALESCE(${change.finishedAt ?? null}::timestamptz, finished_at) END`,
            ...(change.iterations === undefined ? {} : { iterations: change.iterations }),
            ...(change.killedBy === undefined ? {} : { killed_by: change.killedBy }),
            updated_at: change.now,
          })
          .where('tenant_id', '=', this.tenantId)
          .where('id', '=', id)
          .where('status', 'in', from)
          .returning(['status', 'stop_reason'])
          .executeTakeFirst();
        if (row === undefined) return undefined;
        await appendPlatformEvent(
          db,
          this.tenantId,
          id,
          change.source,
          {
            type: 'run_ended',
            payload: {
              status: runEndStatus(row.status, row.stop_reason),
              ...(row.stop_reason === null ? {} : { stop_reason: row.stop_reason }),
            },
          },
          change.now,
        );
        return row.status as FinalRunStatus;
      }),
    );
  }

  /**
   * Records the commit the runner pushed for a `succeeded` run (C08, ADR-M38 §2.2): `head_sha`
   * goes from null to `headSha` once (migration 0017). Returns false when the run is not
   * `succeeded` or already has another head; true when it holds `headSha` (also a repeat).
   */
  async recordPushedHead(id: string, headSha: string, now: Date): Promise<boolean> {
    if (!isUuid(id) || !/^[0-9a-f]{40}$/.test(headSha)) return false;
    const result = await this.run(
      this.db
        .updateTable('runs')
        .set({ head_sha: headSha, updated_at: now })
        .where('tenant_id', '=', this.tenantId)
        .where('id', '=', id)
        .where('status', '=', 'succeeded')
        .where('head_sha', 'is', null)
        .executeTakeFirst(),
    );
    if (result.numUpdatedRows === 1n) return true;
    return (await this.getById(id))?.head_sha === headSha;
  }

  /** Runs of one intent, by attempt. */
  listForIntent(intentId: string): Promise<Run[]> {
    if (!isUuid(intentId)) return Promise.resolve([]);
    return this.run(
      this.db
        .selectFrom('runs')
        .selectAll()
        .where('tenant_id', '=', this.tenantId)
        .where('intent_id', '=', intentId)
        .orderBy('attempt')
        .execute(),
    );
  }
}
