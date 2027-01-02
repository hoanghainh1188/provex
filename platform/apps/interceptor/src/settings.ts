// Settings of the Interceptor Service (issue #122, design/ADR-C08 D1), from the environment. No secret is
// one of them: the database password and the service key are in OpenBao (AppRole `interceptor`).
import { z } from 'zod';

export const INTERCEPTOR_ENV = {
  port: 'SDLC_INTERCEPTOR_PORT',
  dbHost: 'SDLC_INTERCEPTOR_DB_HOST',
  dbPort: 'SDLC_INTERCEPTOR_DB_PORT',
  dbName: 'SDLC_INTERCEPTOR_DB_NAME',
  dbSecretPath: 'SDLC_INTERCEPTOR_DB_SECRET_PATH',
  keySecretPath: 'SDLC_INTERCEPTOR_KEY_SECRET_PATH',
  modelTypesFile: 'SDLC_INTERCEPTOR_MODEL_TYPES_FILE',
} as const;

const port = z.coerce.number().int().min(1).max(65_535);
/** The AppRole reads `kv/data/interceptor/*` only. */
const secretPath = z.string().regex(/^interceptor\/[A-Za-z0-9_.-]+$/);

const schema = z.object({
  [INTERCEPTOR_ENV.port]: port.default(8080),
  [INTERCEPTOR_ENV.dbHost]: z.string().min(1).default('postgres'),
  [INTERCEPTOR_ENV.dbPort]: port.default(5432),
  [INTERCEPTOR_ENV.dbName]: z
    .string()
    .regex(/^[a-z_][a-z0-9_]{0,62}$/)
    .default('platform'),
  [INTERCEPTOR_ENV.dbSecretPath]: secretPath.default('interceptor/database'),
  [INTERCEPTOR_ENV.keySecretPath]: secretPath.default('interceptor/service-key'),
  [INTERCEPTOR_ENV.modelTypesFile]: z
    .string()
    .regex(/^\/[^\s]+$/)
    .default('/run/litellm-models/models.jsonl'),
});

export interface InterceptorSettings {
  readonly port: number;
  readonly database: {
    readonly host: string;
    readonly port: number;
    readonly name: string;
    readonly secretPath: string;
  };
  readonly keySecretPath: string;
  readonly modelTypesFile: string;
}

export class SettingsError extends Error {
  override readonly name = 'SettingsError';

  constructor(readonly setting: string) {
    super(`interceptor.settings.invalid: ${setting}`);
  }
}

export function loadSettings(
  env: Readonly<Record<string, string | undefined>>,
): InterceptorSettings {
  const parsed = schema.safeParse(env);
  if (!parsed.success) throw new SettingsError(String(parsed.error.issues[0]?.path[0] ?? ''));
  const v = parsed.data;
  return {
    port: v[INTERCEPTOR_ENV.port],
    database: {
      host: v[INTERCEPTOR_ENV.dbHost],
      port: v[INTERCEPTOR_ENV.dbPort],
      name: v[INTERCEPTOR_ENV.dbName],
      secretPath: v[INTERCEPTOR_ENV.dbSecretPath],
    },
    keySecretPath: v[INTERCEPTOR_ENV.keySecretPath],
    modelTypesFile: v[INTERCEPTOR_ENV.modelTypesFile],
  };
}
