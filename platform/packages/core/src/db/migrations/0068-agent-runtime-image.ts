// Migration 0068: the ProvEx Engine in the agent register (issue #114, design/ADR-C07 D1, D2;
// design/D-05 §6.1 version 1.84). Rules for every migration: see the header of 0001-tenancy.ts and
// design/ADR-M09. Migrations 0001–0067 are merged and never edited.
//
// - `agents.adapter` may be `provex-engine`. The evaluation tables keep the two older adapters.
// - `agents.runtime_image_ref`, `agents.runtime_image_digest`: the image the engine runs in, its
//   name without tag or digest, and `sha256:…`. Both are set for `provex-engine` and null for every
//   other adapter (CHECK). Part of the agent's configuration: the trigger of migrations 0008, 0037
//   and 0049 now covers them too (a change only with a new version, while `proposed` or
//   `suspended`).
import { defineMigration } from './define.js';

// The same pattern as RUNTIME_IMAGE_REF_PATTERN in agents/rules.ts.
const IMAGE_CHECK = `CHECK (
       (runtime_image_ref IS NULL) = (adapter <> 'provex-engine')
       AND (runtime_image_digest IS NULL) = (adapter <> 'provex-engine')
       AND (runtime_image_ref IS NULL OR (char_length(runtime_image_ref) <= 255 AND runtime_image_ref
         ~ '^([a-z0-9][a-z0-9.-]*(:[0-9]{1,5})?/)?[a-z0-9]+([._-]+[a-z0-9]+)*(/[a-z0-9]+([._-]+[a-z0-9]+)*)*$'))
       AND (runtime_image_digest IS NULL OR runtime_image_digest ~ '^sha256:[0-9a-f]{64}$'))`;

const adapterCheck = (adapters: readonly string[]) =>
  `CHECK (adapter IN (${adapters.map((a) => `'${a}'`).join(', ')}))`;

// The configuration columns of migrations 0008, 0037 and 0049, and the two new ones.
const configColumns = (image: boolean): string[] => [
  'model_ref',
  'instructions_ref',
  'instructions_sha256',
  'allowed_tools',
  'max_autonomy',
  'approved_environments',
  'adapter',
  'root_instructions_ref',
  'root_instructions_sha256',
  ...(image ? ['runtime_image_ref', 'runtime_image_digest'] : []),
];

const agentsChanges = (image: boolean) => `CREATE OR REPLACE FUNCTION agents_changes()
       RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
     BEGIN
       IF OLD.status = 'retired' THEN
         RAISE EXCEPTION 'agent %: retired', OLD.id USING ERRCODE = 'SDA09';
       END IF;
       IF NEW.status <> OLD.status AND NOT (
            (OLD.status = 'proposed'    AND NEW.status IN ('active', 'retired'))
         OR (OLD.status = 'active'      AND NEW.status IN ('suspended', 'quarantined', 'retired'))
         OR (OLD.status = 'suspended'   AND NEW.status IN ('active', 'quarantined', 'retired'))
         OR (OLD.status = 'quarantined' AND NEW.status IN ('suspended', 'retired'))) THEN
         RAISE EXCEPTION 'agent %: status % cannot become %', OLD.id, OLD.status, NEW.status
           USING ERRCODE = 'SDA09';
       END IF;
       IF NEW.version IS DISTINCT FROM OLD.version
          OR ${configColumns(image)
            .map((c) => `NEW.${c} IS DISTINCT FROM OLD.${c}`)
            .join('\n          OR ')}
       THEN
         IF OLD.status NOT IN ('proposed', 'suspended') OR NEW.status <> OLD.status
            OR NEW.version = OLD.version THEN
           RAISE EXCEPTION 'agent %: configuration changes need a new version while proposed or suspended',
             OLD.id USING ERRCODE = 'SDA09';
         END IF;
       END IF;
       IF NEW.last_recertified_at IS DISTINCT FROM OLD.last_recertified_at
          AND (NEW.last_recertified_at IS NULL OR NEW.last_recertified_at < OLD.last_recertified_at) THEN
         RAISE EXCEPTION 'agent %: the recertification date never goes back', OLD.id
           USING ERRCODE = 'SDA09';
       END IF;
       RETURN NEW;
     END $$`;

export const migration0068AgentRuntimeImage = defineMigration({
  up: [
    `ALTER TABLE agents DROP CONSTRAINT agents_adapter_check,
       ADD CONSTRAINT agents_adapter_check ${adapterCheck(['openhands', 'opencode', 'provex-engine'])},
       ADD COLUMN runtime_image_ref text,
       ADD COLUMN runtime_image_digest text,
       ADD CONSTRAINT agents_runtime_image_check ${IMAGE_CHECK}`,
    agentsChanges(true),
    `GRANT UPDATE (runtime_image_ref, runtime_image_digest) ON agents TO platform_app`,
  ],
  // Development only (ADR-M09). Fails while the register holds an engine agent.
  down: [
    `REVOKE UPDATE (runtime_image_ref, runtime_image_digest) ON agents FROM platform_app`,
    agentsChanges(false),
    `ALTER TABLE agents DROP CONSTRAINT agents_runtime_image_check,
       DROP COLUMN runtime_image_digest, DROP COLUMN runtime_image_ref,
       DROP CONSTRAINT agents_adapter_check,
       ADD CONSTRAINT agents_adapter_check ${adapterCheck(['openhands', 'opencode'])}`,
  ],
});
