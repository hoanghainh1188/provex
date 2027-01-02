#!/usr/bin/env node
// Entry point of the Interceptor Service (issue #122, design/ADR-C08 D1).
// Tracing starts first (ADR-M35): `./telemetry.js` must stay the first import.
import { tracing, tracingEndpointValid } from './telemetry.js';

import { createJsonLogger, logIdleDbErrors, PlatformDatabase } from '@provex/core';
import { t } from '@provex/messages';
import type { RedactedSecret } from '@provex/platform-contracts';
import { OpenBaoClient } from '@provex/secrets';
import { activeTraceIds, OTEL_ENDPOINT_ENV } from '@provex/telemetry';

import { createDecide, type ServiceLog } from './decide.js';
import { ChainHistogram } from './histogram.js';
import { readModelTypes } from './model-types.js';
import { createInterceptorServer } from './server.js';
import { loadSettings, SettingsError, type InterceptorSettings } from './settings.js';

/** The database role of every platform process (ADR-M09 section 2.3). */
const DB_USER = 'platform_app';

const logger = createJsonLogger({
  write: (line) => process.stderr.write(line),
  now: () => new Date(),
  traceIds: activeTraceIds,
});
const log: ServiceLog = (level, event, fields) => logger.log(level, event, fields);

/** Both secrets are read once: after a rotation the service is restarted (runbook T11). */
async function readSecrets(settings: InterceptorSettings) {
  const openbao = OpenBaoClient.fromEnv(process.env, logger);
  try {
    await openbao.assertReady();
    const field = async (path: string, name: string): Promise<RedactedSecret> => {
      const value = (await openbao.kv().read(path)).data[name];
      if (!value) throw new Error(t('interceptor.start.no_field', { path, field: name }));
      return value;
    };
    return {
      dbPassword: await field(settings.database.secretPath, 'password'),
      serviceKey: await field(settings.keySecretPath, 'value'),
    };
  } finally {
    await openbao.close();
  }
}

function connect({ database }: InterceptorSettings, password: RedactedSecret): PlatformDatabase {
  const url = new URL(`postgres://${database.host}:${String(database.port)}/${database.name}`);
  url.username = DB_USER;
  url.password = password.reveal();
  return PlatformDatabase.connect({
    connectionString: url.toString(),
    applicationName: 'sdlc-interceptor',
    onIdleError: logIdleDbErrors(logger),
  });
}

async function main(): Promise<void> {
  if (!tracingEndpointValid) throw new SettingsError(OTEL_ENDPOINT_ENV);
  const settings = loadSettings(process.env);
  const { dbPassword, serviceKey } = await readSecrets(settings);
  const db = connect(settings, dbPassword);
  await db.system.ping();

  const server = createInterceptorServer({
    decide: createDecide({
      db,
      log,
      providerTypes: () =>
        readModelTypes(settings.modelTypesFile, () =>
          log('error', 'interceptor.model_types_unreadable'),
        ),
    }),
    ready: () => db.system.ping(),
    serviceKey,
    histogram: new ChainHistogram(),
    log,
  });
  server.listen(settings.port, '0.0.0.0', () => {
    log('info', 'interceptor.started', {
      message: t('interceptor.start.listening', { port: settings.port }),
    });
  });

  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    // Calls that are being decided get their answer first.
    server.close(() => {
      void Promise.allSettled([db.close(), tracing?.shutdown()]).then(() => process.exit(0));
    });
    server.closeIdleConnections();
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

main().catch((error: unknown) => {
  const reason =
    error instanceof SettingsError
      ? t('interceptor.settings.invalid', { name: error.setting })
      : error instanceof Error
        ? error.message
        : String(error);
  log('error', 'interceptor.start_failed', { message: t('interceptor.start.failed', { reason }) });
  process.exit(1);
});
