// #118 (ADR-C05 D6, D7): the runner follows an engine (a fake one behind real HTTP, a stub of Docker)
// and stores its events on a live PostgreSQL.
import http from 'node:http';
import type { AddressInfo } from 'node:net';

import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest';

import {
  DockerClient,
  EngineClient,
  followEngine,
  type FollowEngine,
} from '../../../apps/runner/src/index.js';
import { LABELS, runLabels, runNames } from '../../../apps/runner/src/names.js';
import { packTar } from '../../../apps/runner/src/workspace/tar.js';
import { evidenceGaps } from '../../../packages/core/src/run-events/index.js';
import { engineEvent, finished, gateStep, json } from '../../run-contract/engine-event-helpers.js';
import { settings } from '../../runner/helpers.js';
import { StubDocker } from '../../runner/stub-docker.js';
import { seedEngineRun, type EngineRun } from './engine-run-seed.js';
import { createTestDatabase, describeDb, type TestDatabase } from './helpers.js';

const KEY = 'k'.repeat(43);

/** Answers `poll` like the engine: the events after `last_seq`, at most 100. */
class FakeEngine {
  events: unknown[] = [];
  state = 'running';
  /** Instead of the normal answer. */
  answer: ((res: http.ServerResponse) => void) | undefined;
  readonly confirmed: number[] = [];
  readonly server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      if (req.headers['x-session-api-key'] !== KEY || req.url !== '/v1/poll') {
        res.writeHead(401).end();
        return;
      }
      const { last_seq } = JSON.parse(Buffer.concat(chunks).toString()) as { last_seq: number };
      this.confirmed.push(last_seq);
      if (this.answer) return this.answer(res);
      res.end(
        json({
          api_version: 1,
          state: this.state,
          progress: { model_calls: 0, tool_calls: 0, gate_steps: 0 },
          events: this.events.slice(last_seq, last_seq + 100),
          step: null,
        }),
      );
    });
  });

  async start(): Promise<string> {
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${String((this.server.address() as AddressInfo).port)}`;
  }

  stop(): void {
    this.server.closeAllConnections();
    this.server.close();
  }
}

describeDb('#118: the runner follows the engine', () => {
  let t: TestDatabase;
  let docker: StubDocker;
  let engine: FakeEngine;
  let url: string;
  let run: EngineRun;
  let problems: unknown[][];

  beforeAll(async () => {
    t = await createTestDatabase();
  }, 60_000);
  afterAll(async () => {
    await t?.drop();
  });
  beforeEach(async () => {
    docker = await StubDocker.start();
    engine = new FakeEngine();
    url = await engine.start();
    run = await seedEngineRun(t, 'running');
    problems = [];
    const { container } = runNames(run.runId);
    docker.containers.set('c1', {
      id: 'c1',
      name: container,
      spec: { Labels: runLabels(settings().instance, run.runId, run.tenantId) },
      running: true,
      archives: [],
    });
  });
  afterEach(async () => {
    engine.stop();
    await docker.stop();
  });

  const follow = (extra: Partial<FollowEngine> = {}) =>
    followEngine({
      scope: run.scope as unknown as FollowEngine['scope'],
      docker: new DockerClient({ socketPath: docker.socketPath }),
      settings: settings(),
      client: new EngineClient({ baseUrl: url, sessionKey: KEY }),
      runId: run.runId,
      signal: new AbortController().signal,
      onProblem: (...problem) => problems.push(problem),
      timing: { pollMs: 5, requestMs: 200, silentMs: 60 },
      ...extra,
    });
  const stored = async () =>
    (await run.scope.runEventsV1.list(run.runId)).map(
      (e) => `${e.source}:${e.seq}:${e.event_type}`,
    );
  const status = async () => {
    const row = await run.scope.runs.getById(run.runId);
    return [row?.status, row?.stop_reason];
  };
  const queue = (content: string) => {
    docker.containers.get('c1')!.exported = packTar([
      { type: 'file', path: 'events.jsonl', content: Buffer.from(content) },
    ]);
  };
  const lines = (events: readonly unknown[]) => events.map((e) => `${json(e)}\n`).join('');

  it('stores every event, confirms it after that, and leaves the end of the run to the caller', async () => {
    engine.events = Array.from({ length: 149 }, (_, i) => gateStep(i + 1, run));
    engine.events.push(finished(150, run));
    const answers: number[] = [];
    expect(await follow({ onAnswer: (a) => answers.push(a.events.length) })).toEqual({
      outcome: 'ended',
      lastEvent: 'agent_finished',
    });
    expect(engine.confirmed).toEqual([0, 100, 150]);
    expect(answers).toEqual([100, 50, 0]);
    expect(await stored()).toHaveLength(150);
    expect(await status()).toEqual(['running', null]);
    expect(docker.containers.get('c1')!.running).toBe(true);
  });

  it('does not confirm what the database did not store, and takes it at the next poll', async () => {
    engine.events = [finished(1, run)];
    let failures = 2;
    const runEventsV1 = {
      receive: (...args: Parameters<typeof run.scope.runEventsV1.receive>) =>
        failures-- > 0
          ? Promise.reject(new Error('connection lost'))
          : run.scope.runEventsV1.receive(...args),
    };
    const scope = Object.create(run.scope, { runEventsV1: { value: runEventsV1 } }) as never;
    expect(await follow({ scope })).toMatchObject({ outcome: 'ended' });
    expect(engine.confirmed).toEqual([0, 0, 0, 1]);
    expect(problems).toEqual([['events_not_stored'], ['events_not_stored']]);
    expect(await stored()).toEqual(['engine:1:agent_finished']);
  });

  it.each([
    ['other_run', (r: EngineRun) => gateStep(1, { ...r, runId: r.correlationId }), 1],
    ['other_tenant', (r: EngineRun) => gateStep(1, { ...r, tenantId: r.correlationId }), 1],
    ['other_correlation', (r: EngineRun) => gateStep(1, { ...r, correlationId: r.runId }), 1],
    [
      'source_not_allowed',
      (r: EngineRun) => ({
        ...engineEvent(1, 'run_ended', { status: 'failed' }, r),
        source: 'runner',
      }),
      1,
    ],
    // The engine may not send it at all: the contract refuses the whole answer.
    [
      'invalid_event',
      (r: EngineRun) => engineEvent(1, 'run_ended', { status: 'failed' }, r),
      undefined,
    ],
  ])('ends the run as failed for an event with %s', async (reason, event, events) => {
    engine.events = [event(run)];
    expect(await follow()).toEqual({ outcome: 'refused', status: 'failed' });
    expect(await status()).toEqual(['failed', 'engine_events_refused']);
    expect(docker.containers.get('c1')!.running).toBe(false);
    expect(await stored()).toEqual(['runner:1:run_ended']);
    expect(problems).toEqual([[reason, events]]);
    expect((await run.scope.runEvents.list(run.runId)).at(-1)).toMatchObject({
      event_type: 'engine_events_refused',
      payload: events === undefined ? { reason } : { reason, events },
    });
  });

  it('reads the rest of the queue of a dead engine before it ends the run', async () => {
    const events = [gateStep(1, run), gateStep(2, run), finished(3, run)];
    queue(`${lines(events)}{"event_schema":1,"cut`);
    docker.containers.get('c1')!.running = false;
    engine.stop();
    expect(await follow()).toEqual({ outcome: 'lost', status: 'failed' });
    expect(await status()).toEqual(['failed', 'engine_lost']);
    expect(await stored()).toEqual([
      'engine:1:gate_step_finished',
      'engine:2:gate_step_finished',
      'engine:3:agent_finished',
      'runner:1:agent_failed',
      'runner:2:run_ended',
    ]);
    expect(docker.trace.some((call) => call.startsWith('DELETE'))).toBe(false);
  });

  it('keeps what it has when the queue cannot be read or is wrong; the evidence is not complete', async () => {
    const known = gateStep(1, run);
    await run.scope.runEventsV1.receive(run.runId, [json(known)]);
    queue(lines([known, gateStep(3, run)]));
    docker.containers.get('c1')!.running = false;
    engine.stop();
    await follow();
    expect(problems).toEqual([['seq_gap', 1]]);
    expect(await stored()).toEqual([
      'engine:1:gate_step_finished',
      'runner:1:agent_failed',
      'runner:2:run_ended',
    ]);
    expect(evidenceGaps(await run.scope.runEventsV1.list(run.runId))).toEqual(['engine_not_ended']);
  });

  it.each([
    ['an error status', (res: http.ServerResponse) => res.writeHead(500).end()],
    ['no answer', () => undefined],
  ])(
    'loses an engine that still runs after the time limit with %s, and kills it',
    async (_, answer) => {
      engine.answer = answer;
      const started = performance.now();
      expect(await follow({ timing: { pollMs: 5, requestMs: 20, silentMs: 100 } })).toEqual({
        outcome: 'lost',
        status: 'failed',
      });
      expect(performance.now() - started).toBeGreaterThanOrEqual(100);
      expect(docker.trace.filter((call) => call.endsWith('/kill'))).toHaveLength(1);
      expect(docker.containers.get('c1')!.running).toBe(false);
    },
  );

  it('a short silence is not a loss', async () => {
    let polls = 0;
    engine.events = [finished(1, run)];
    engine.answer = (res) => {
      polls += 1;
      if (polls === 3) engine.answer = undefined;
      res.writeHead(503).end();
    };
    expect(await follow({ timing: { pollMs: 5, requestMs: 200, silentMs: 5_000 } })).toMatchObject({
      outcome: 'ended',
    });
  });

  it('an engine that finished without a last event is lost', async () => {
    engine.state = 'finished';
    expect(await follow()).toEqual({ outcome: 'lost', status: 'failed' });
  });

  it('a run being killed ends as killed, also when its engine is lost', async () => {
    await run.scope.runs.transition(run.runId, {
      from: ['running'],
      to: 'stopping',
      now: new Date(),
    });
    docker.containers.get('c1')!.running = false;
    engine.stop();
    expect(await follow()).toEqual({ outcome: 'lost', status: 'stopped_killed' });
    expect((await run.scope.runEventsV1.list(run.runId)).at(-1)?.payload).toEqual({
      status: 'stopped',
      stop_reason: 'killed',
    });
  });

  it('never reads the queue of a container that is not its own', async () => {
    queue(lines([gateStep(1, run)]));
    const container = docker.containers.get('c1')!;
    container.spec = { Labels: { ...(container.spec.Labels as object), [LABELS.runId]: 'other' } };
    container.running = false;
    engine.stop();
    await follow();
    expect(problems).toEqual([['runner.workspace.not_own_sandbox']]);
    expect(await stored()).toEqual(['runner:1:agent_failed', 'runner:2:run_ended']);
  });

  it('stops following on a signal and changes nothing', async () => {
    const abort = new AbortController();
    setTimeout(() => abort.abort(), 20);
    expect(await follow({ signal: abort.signal })).toEqual({ outcome: 'aborted' });
    expect(await status()).toEqual(['running', null]);
  });
});
