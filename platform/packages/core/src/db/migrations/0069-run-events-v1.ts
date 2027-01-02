// Migration 0069: the Run Events v1 of ProvEx Engine runs (issue #118, design/ADR-C05 D6, D-05 §6.4
// version 1.85). Rules for every migration: see the header of 0001-tenancy.ts and design/ADR-M09.
// Migrations 0001–0068 are merged and never edited.
//
// - `run_events_v1` (append-only): one row per Run Event of `contracts/`, envelope and payload as
//   received. Separate from `run_events`, the platform's own log: both have `agent_finished` and
//   `agent_stopped`, with other payloads.
// - `event_sha256`: SHA-256 of the canonical event. A resend with the same hash changes nothing.
// - Payloads hold codes, IDs, hashes, versions, counts and USD decimals only, like `run_events`; a
//   version label may hold `+`, which `run_event_payload_is_coded` refuses.
import { defineMigration } from './define.js';

const TENANT = `(SELECT NULLIF(current_setting('app.tenant_id', true), '')::uuid)`;

export const migration0069RunEventsV1 = defineMigration({
  up: [
    `CREATE FUNCTION run_event_v1_payload_is_coded(payload jsonb) RETURNS boolean
       LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
       SELECT jsonb_typeof(payload) = 'object'
         AND octet_length(payload::text) <= 2048
         AND (SELECT count(*) FROM jsonb_each(payload)) <= 32
         AND NOT EXISTS (
           SELECT 1 FROM jsonb_each(payload) AS e(key, value)
           WHERE e.key !~ '^[a-z][a-z0-9_]{0,63}$'
              OR NOT (
                (jsonb_typeof(e.value) = 'string'
                   AND (e.value #>> '{}') ~ '^[A-Za-z0-9._:/+-]{1,128}$')
                OR (jsonb_typeof(e.value) = 'number' AND e.value::text ~ '^[0-9]{1,16}$')))
     $$`,
    `CREATE TABLE run_events_v1 (
       id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
       tenant_id      uuid NOT NULL,
       run_id         uuid NOT NULL,
       event_id       uuid NOT NULL,
       correlation_id uuid NOT NULL,
       source         text NOT NULL CHECK (source IN ('control', 'runner', 'engine',
                        'model_gateway', 'tool_gateway', 'interceptor')),
       seq            integer NOT NULL CHECK (seq >= 1),
       event_type     text NOT NULL CHECK (event_type ~ '^[a-z][a-z0-9_]{0,63}$'),
       occurred_at    timestamptz NOT NULL,
       payload        jsonb NOT NULL CHECK (run_event_v1_payload_is_coded(payload)),
       event_sha256   char(64) NOT NULL CHECK (event_sha256 ~ '^[0-9a-f]{64}$'),
       created_at     timestamptz NOT NULL DEFAULT now(),
       CONSTRAINT run_events_v1_seq_key UNIQUE (tenant_id, run_id, source, seq),
       CONSTRAINT run_events_v1_event_id_key UNIQUE (tenant_id, run_id, event_id),
       -- Only the platform says how a run ended (ADR-C05 D6).
       CONSTRAINT run_events_v1_ended_by_platform CHECK (
         event_type <> 'run_ended' OR source IN ('runner', 'control')),
       CONSTRAINT run_events_v1_run_fkey FOREIGN KEY (tenant_id, run_id)
         REFERENCES runs (tenant_id, id) ON DELETE RESTRICT
     )`,
    `CREATE UNIQUE INDEX run_events_v1_one_end_idx ON run_events_v1 (tenant_id, run_id)
       WHERE event_type = 'run_ended'`,
    `CREATE TRIGGER run_events_v1_no_update_delete BEFORE UPDATE OR DELETE
       ON run_events_v1 FOR EACH ROW EXECUTE FUNCTION forbid_mutation()`,
    `CREATE TRIGGER run_events_v1_no_truncate BEFORE TRUNCATE
       ON run_events_v1 FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation()`,
    `REVOKE ALL ON run_events_v1 FROM PUBLIC`,
    `GRANT SELECT, INSERT ON run_events_v1 TO platform_app`,
    `ALTER TABLE run_events_v1 ENABLE ROW LEVEL SECURITY`,
    `ALTER TABLE run_events_v1 FORCE ROW LEVEL SECURITY`,
    `CREATE POLICY tenant_isolation ON run_events_v1 TO platform_app
       USING (tenant_id = ${TENANT}) WITH CHECK (tenant_id = ${TENANT})`,
    `CREATE POLICY owner_all ON run_events_v1 TO platform USING (true) WITH CHECK (true)`,
  ],
  // Development only (ADR-M09).
  down: [`DROP TABLE run_events_v1`, `DROP FUNCTION run_event_v1_payload_is_coded(jsonb)`],
});
