// Tracing of the Interceptor Service (design/ADR-M35 §2.3). Imported FIRST by main.ts: the
// instrumentations must be registered before `pg` and the HTTP server are loaded.
import {
  OTEL_ENDPOINT_ENV,
  parseOtelEndpoint,
  startTracing,
  type Tracing,
} from '@provex/telemetry';

const endpoint = parseOtelEndpoint(process.env[OTEL_ENDPOINT_ENV]);

/** False when `SDLC_OTEL_ENDPOINT` is set but not valid (main.ts stops with a setting error). */
export const tracingEndpointValid = endpoint !== null;

export const tracing: Tracing | undefined = startTracing({
  serviceName: 'sdlc-interceptor',
  endpoint: endpoint ?? undefined,
});
