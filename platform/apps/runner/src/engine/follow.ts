// Follows a started ProvEx Engine to its last event (issue #118, ADR-C05 D6, D7): polls every second,
// stores the events as evidence, and confirms a `seq` only after it is stored. An engine that is
// lost, or that sends an event the platform refuses, is killed and its run fails.
//
// The caller (the adapter, #120) starts the engine, runs the steps it asks for (`onAnswer`), ends a
// run whose engine ended by itself, and cleans up.
import { setTimeout as sleep } from 'node:timers/promises';

import type { PollResponse } from '@provex/contracts';
import {
  DbError,
  isLastEngineEvent,
  RunEventsRefused,
  type RunEventV1Row,
  type TenantScope,
} from '@provex/core';
import type { FinalRunStatus } from '@provex/platform-contracts';

import type { DockerClient } from '../docker/client.js';
import { RunnerError } from '../errors.js';
import { runNames } from '../names.js';
import type { RunnerSettings } from '../settings.js';
import { EngineSilent, type EngineClient } from './client.js';
import { readEventQueue } from './event-queue.js';

/** Stop reasons of a run the follower ended. */
export const ENGINE_LOST = 'engine_lost';
export const ENGINE_EVENTS_REFUSED = 'engine_events_refused';

/** How long a killed container may take to end before its queue is read. */
const KILL_WAIT_MS = 10_000;

const DEFAULT_TIMING = { pollMs: 1_000, requestMs: 10_000, silentMs: 30_000 };

export interface FollowEngine {
  readonly scope: TenantScope;
  readonly docker: DockerClient;
  readonly settings: Pick<RunnerSettings, 'instance'>;
  readonly client: Pick<EngineClient, 'poll'>;
  readonly runId: string;
  /**
   * Stops following, for a kill or a limit. The caller waits for the result, then stops the engine
   * and ends the run.
   */
  readonly signal: AbortSignal;
  /**
   * True once the runner itself stops the engine (D8). An engine that is then gone has done what it
   * was told, so the follower does not end the run as lost: the caller knows why it ended.
   */
  readonly stopping?: () => boolean;
  /** Gets every answer once its events are stored: its `step`, `progress` and `state`. */
  readonly onAnswer?: (answer: PollResponse) => void;
  /** Gets codes only, for the log. */
  readonly onProblem?: (code: string, events?: number) => void;
  /** For tests. */
  readonly timing?: Partial<typeof DEFAULT_TIMING>;
}

export type Followed =
  /**
   * The engine sent its last event, and every event is stored and confirmed. Its result can come a
   * moment later: it is there once the engine is `finished`.
   */
  | { readonly outcome: 'ended'; readonly lastEvent: string }
  | { readonly outcome: 'aborted' }
  /** The run is over: `status` is undefined when someone else ended it first. */
  | { readonly outcome: 'lost' | 'refused'; readonly status: FinalRunStatus | undefined };

/** Rejects only when the database refuses a write for good; the engine is killed by then. */
export async function followEngine(input: FollowEngine): Promise<Followed> {
  const timing = { ...DEFAULT_TIMING, ...input.timing };
  const { signal } = input;
  let lastSeq = 0;
  let lastEvent: string | undefined;
  let finishedBefore = false;
  let answeredAt = performance.now();
  const pause = () => sleep(timing.pollMs, undefined, { signal }).catch(() => undefined);

  while (!signal.aborted) {
    const answer = await ask(input, lastSeq, timing.requestMs);
    if (signal.aborted) break;
    if (answer instanceof RunEventsRefused) return refused(input, answer);
    if (answer === undefined) {
      if (performance.now() - answeredAt >= timing.silentMs || (await hasExited(input))) {
        return lost(input);
      }
      await pause();
      continue;
    }
    answeredAt = performance.now();

    if (answer.events.length > 0) {
      const stored = await store(input, answer);
      if (stored instanceof RunEventsRefused) return refused(input, stored);
      const isNew = stored !== undefined && stored.seq > lastSeq;
      if (stored !== undefined) {
        lastSeq = stored.seq;
        lastEvent = stored.event_type;
        input.onAnswer?.(answer);
      }
      // More events can be waiting; the same ones again are not worth a busy loop.
      if (!isNew) await pause();
      continue;
    }
    input.onAnswer?.(answer);
    // The engine answered with nothing new, so it has the confirmation of its last event.
    if (lastEvent !== undefined && isLastEngineEvent(lastEvent)) {
      return { outcome: 'ended', lastEvent };
    }
    // Finished without a last event, and nothing the engine wrote while it answered: none will come.
    if (answer.state === 'finished') {
      if (finishedBefore) return lost(input);
      finishedBefore = true;
    }
    await pause();
  }
  return { outcome: 'aborted' };
}

/** Undefined when the engine does not answer. */
async function ask(
  { client, signal }: FollowEngine,
  lastSeq: number,
  timeoutMs: number,
): Promise<PollResponse | RunEventsRefused | undefined> {
  try {
    return await client.poll(lastSeq, timeoutMs, signal);
  } catch (error) {
    if (error instanceof RunEventsRefused) return error;
    if (error instanceof EngineSilent) return undefined;
    throw error;
  }
}

/**
 * The last stored event. Undefined when the database does not answer: the engine sends them again.
 * Rejects for an error that another try does not change.
 */
async function store(
  input: FollowEngine,
  answer: PollResponse,
): Promise<RunEventV1Row | RunEventsRefused | undefined> {
  try {
    const events = await input.scope.runEventsV1.receive(
      input.runId,
      answer.events.map((event) => JSON.stringify(event)),
    );
    return events.filter((event) => event.source === 'engine').at(-1);
  } catch (error) {
    if (error instanceof RunEventsRefused) return error;
    if (error instanceof DbError) {
      await killEngine(input);
      throw error;
    }
    input.onProblem?.('events_not_stored');
    return undefined;
  }
}

/** Whether the container is gone or stopped. Docker not answering says nothing about the engine. */
async function hasExited({ docker, runId }: FollowEngine): Promise<boolean> {
  try {
    const info = await docker.containerInspect(runNames(runId).container);
    return info?.State.Running !== true;
  } catch {
    return false;
  }
}

/** Kills the engine and waits for its end. False when Docker did not confirm it. */
export async function killEngine(
  input: Pick<FollowEngine, 'docker' | 'runId' | 'onProblem'>,
): Promise<boolean> {
  const { container } = runNames(input.runId);
  try {
    await input.docker.containerKill(container);
    await input.docker.containerWait(container, KILL_WAIT_MS);
    return true;
  } catch (error) {
    input.onProblem?.(error instanceof RunnerError ? error.key : 'engine_not_killed');
    return false;
  }
}

async function recordRefusal(
  scope: TenantScope,
  input: Pick<FollowEngine, 'runId' | 'onProblem'>,
  error: RunEventsRefused,
) {
  input.onProblem?.(error.reason, error.events);
  await scope.runEvents.append(input.runId, 'engine_events_refused', {
    reason: error.reason,
    ...(error.events === undefined ? {} : { events: error.events }),
  });
}

async function refused(input: FollowEngine, error: RunEventsRefused): Promise<Followed> {
  await killEngine(input);
  const status = await input.scope.transaction(async (tx) => {
    await recordRefusal(tx, input, error);
    return fail(tx, input.runId, ENGINE_EVENTS_REFUSED);
  });
  return { outcome: 'refused', status };
}

async function lost(input: FollowEngine): Promise<Followed> {
  const { scope, runId } = input;
  // A queue that may still change is not read.
  if (await killEngine(input)) await storeQueue(input);
  if (input.stopping?.() === true) return { outcome: 'aborted' };
  const status = await scope.transaction(async (tx) => {
    await tx.runEventsV1.recordEngineLost(runId, new Date());
    return fail(tx, runId, ENGINE_LOST);
  });
  return { outcome: 'lost', status };
}

/** Stores what the dead engine had not handed over. What cannot be read or is refused is lost. */
export async function storeQueue(
  input: Pick<FollowEngine, 'scope' | 'docker' | 'settings' | 'runId' | 'onProblem'>,
): Promise<void> {
  try {
    const events = await readEventQueue(input.docker, input.settings, input.runId);
    await input.scope.runEventsV1.receive(input.runId, events);
  } catch (error) {
    if (error instanceof RunEventsRefused) await recordRefusal(input.scope, input, error);
    else if (error instanceof RunnerError) input.onProblem?.(error.key);
    else throw error;
  }
}

function fail(
  scope: TenantScope,
  runId: string,
  stopReason: string,
): Promise<FinalRunStatus | undefined> {
  const now = new Date();
  return scope.runs.end(runId, {
    from: ['provisioning', 'running'],
    to: 'failed',
    source: 'runner',
    now,
    finishedAt: now,
    stopReason,
  });
}
