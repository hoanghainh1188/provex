// Run Events v1 as the engine writes them (#118).
import crypto from 'node:crypto';

export interface EventRun {
  readonly runId: string;
  readonly tenantId: string;
  readonly correlationId: string;
}

export const ENGINE_RUN: EventRun = {
  runId: crypto.randomUUID(),
  tenantId: crypto.randomUUID(),
  correlationId: crypto.randomUUID(),
};

export function engineEvent(
  seq: number,
  type: string,
  payload: Record<string, unknown>,
  run: EventRun = ENGINE_RUN,
) {
  return {
    event_schema: 1,
    event_id: crypto.randomUUID(),
    run_id: run.runId,
    tenant_id: run.tenantId,
    correlation_id: run.correlationId,
    seq,
    type,
    source: 'engine',
    occurred_at: '2027-01-01T08:00:00.000Z',
    payload,
  };
}

export const gateStep = (seq: number, run?: EventRun, step = 'test', attempt = 1) =>
  engineEvent(seq, 'gate_step_finished', { step, result: 'pass', attempt, duration_ms: 5 }, run);

export const finished = (seq: number, run?: EventRun) =>
  engineEvent(
    seq,
    'agent_finished',
    { iterations: 3, changed_files: 1, input_tokens: 10, output_tokens: 5, cost_usd: '0.01' },
    run,
  );

export const json = (value: unknown): string => JSON.stringify(value);
