// Runs the steps of one ProvEx Engine run (issue #128, ADR-C05 D2, D8): one container per command, one
// at a time, removed right after. The engine never talks to Docker; it asks through its API (the
// adapter, #120). Command, paths and output are client data: nothing here logs them.
import type { StepResult } from '@provex/contracts';

import type { DockerClient } from '../docker/client.js';
import { assertSafeStepSpec } from '../docker/guard-step.js';
import { RunnerError } from '../errors.js';
import { runLabels, runNames, stepName } from '../names.js';
import { ensureImage } from '../sandbox/lifecycle.js';
import type { RunnerSettings } from '../settings.js';
import { buildStepSpec, type StepRequest, type StepRun } from './spec.js';
import { StepOutput } from './step-output.js';

/** How long a killed container may take to end before its output is read anyway. */
const KILL_WAIT_MS = 10_000;
/** The runner's own timer ends a step; Docker's answer may come a little later. */
const WAIT_SLACK_MS = 60_000;

/** Creating a container fills its temporary volumes from the image: toolchains, so slow. */
const CREATE_TIMEOUT_MS = 120_000;
/** How long another removal of the same container may take. */
const REMOVAL_WAIT_MS = 10_000;
const REMOVAL_POLL_MS = 200;

type Ended = StepResult['ended'];

/** Creates the second volume of an engine run: trees, caches and the event queue (ADR-C05 D2). */
export async function createStateVolume(
  docker: DockerClient,
  settings: RunnerSettings,
  runId: string,
  tenantId: string,
): Promise<void> {
  await docker.volumeCreate(
    runNames(runId).stateVolume,
    runLabels(settings.instance, runId, tenantId),
  );
}

function isRefusal(error: unknown): boolean {
  return error instanceof RunnerError && error.key === 'runner.docker.spec_refused';
}

/** Docker gave no answer: nobody knows whether it did, or still will do, what was asked. */
function isUnanswered(error: unknown): boolean {
  return (
    error instanceof RunnerError &&
    (error.key === 'runner.docker.timeout' || error.key === 'runner.docker.unreachable')
  );
}

function isConflict(error: unknown): boolean {
  return error instanceof RunnerError && error.key === 'runner.docker.conflict';
}

/** Resolves to `undefined` when `work` takes longer than `ms`. */
async function within<T>(work: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), ms);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

export interface StepRunnerOptions {
  /** Gets the message key of a failure behind `refused` or `never_started`: a code, for the log. */
  readonly onFailure?: (code: string) => void;
  readonly createTimeoutMs?: number;
}

export class StepRunner {
  #stopped = false;
  #busy = false;
  /** The step whose container may exist: from just before its creation to its removal. */
  #current: { readonly name: string; readonly done: Promise<unknown> } | undefined;
  /** Containers that could not be removed. No other step starts before they are gone. */
  readonly #leftovers = new Set<string>();
  /** Containers Docker did not confirm, so they may still appear. They never run: no start. */
  readonly #unconfirmed = new Set<string>();

  constructor(
    private readonly docker: DockerClient,
    private readonly settings: RunnerSettings,
    private readonly stepRun: StepRun,
    private readonly options: StepRunnerOptions = {},
  ) {}

  /**
   * Runs one step to its end. Rejects only when Docker fails after the command started: then nobody
   * knows how the command ended.
   */
  async run(request: StepRequest): Promise<StepResult> {
    if (this.#stopped) return result(request, 'cancelled');
    if (this.#busy) return result(request, 'refused');
    this.#busy = true;
    try {
      const done = await this.#run(request);
      return this.#stopped ? result(request, 'cancelled') : done;
    } catch (error) {
      if (this.#stopped) return result(request, 'cancelled');
      throw error;
    } finally {
      this.#busy = false;
    }
  }

  /**
   * Stops for good (kill, time cap, budget): removes the running step container. When it returns, no
   * container of a step is left and none will start; it rejects when Docker could not remove one.
   */
  async stop(): Promise<void> {
    this.#stopped = true;
    const current = this.#current;
    if (current !== undefined) {
      await this.#remove(current.name);
      await current.done.catch(() => undefined);
    }
    await this.#removeLeftovers();
  }

  async #run(request: StepRequest): Promise<StepResult> {
    const name = stepName(this.stepRun.names.runId, request.step_id);
    const context = {
      ...this.stepRun,
      kind: request.kind,
      npmRegistry: this.settings.npmRegistry,
    };
    let spec;
    try {
      spec = buildStepSpec(this.stepRun, request, this.settings);
      // The client checks again; here a refused step costs no image pull and no clean-up.
      assertSafeStepSpec(name, spec, context, this.settings.sandboxRuntime);
    } catch (error) {
      if (isRefusal(error)) return this.#failed(request, 'refused', error);
      throw error;
    }
    try {
      await this.#removeLeftovers();
      await ensureImage(this.docker, spec.Image);
    } catch (error) {
      return this.#failed(request, 'never_started', error);
    }
    if (this.#stopped) return result(request, 'cancelled');
    const done = this.#inContainer(request, name, () =>
      this.docker.stepContainerCreate(
        name,
        spec,
        context,
        this.options.createTimeoutMs ?? CREATE_TIMEOUT_MS,
      ),
    );
    this.#current = { name, done };
    try {
      return await done;
    } finally {
      this.#current = undefined;
    }
  }

  async #inContainer(
    request: StepRequest,
    name: string,
    create: () => Promise<unknown>,
  ): Promise<StepResult> {
    try {
      try {
        await create();
      } catch (error) {
        if (isUnanswered(error)) this.#unconfirmed.add(name);
        return this.#failed(request, 'never_started', error);
      }
      // A stop that came during the creation found nothing to remove.
      if (this.#stopped) return result(request, 'cancelled');
      try {
        await this.docker.containerStart(name);
      } catch (error) {
        // Without an answer the command may have run.
        if (isUnanswered(error)) throw error;
        return this.#failed(request, 'never_started', error);
      }
      return await this.#finish(request, name);
    } finally {
      this.#leftovers.add(name);
      // The result stands. The container is tried again before the next step, and by the clean-up
      // of the run, which reports it.
      await this.#removeLeftovers().catch(() => undefined);
    }
  }

  async #finish(request: StepRequest, name: string): Promise<StepResult> {
    const limitMs = request.timeout_s * 1000;
    const wait = this.docker.containerWait(name, limitMs + WAIT_SLACK_MS);
    // It is awaited below; this only stops Node from reporting a rejection while nobody waits.
    wait.catch(() => undefined);
    const exitCode = await within(wait, limitMs);
    if (exitCode === undefined) {
      await this.docker.containerKill(name);
      await within(wait, KILL_WAIT_MS);
    }
    // Also after exit code 0: a command can hide that one of its processes was killed.
    const info = exitCode !== undefined ? await this.docker.containerInspect(name) : undefined;
    const ended: Ended =
      exitCode === undefined
        ? 'timed_out'
        : info?.State.OOMKilled === true
          ? 'out_of_memory'
          : 'exited';
    const output = new StepOutput();
    await this.docker.containerLogStream(name, (chunk) => output.push(chunk));
    const { text, truncated } = output.end();
    return {
      ...result(request, ended),
      exit_code: ended === 'exited' ? (exitCode ?? null) : null,
      output: text,
      output_truncated: truncated,
    };
  }

  #failed(request: StepRequest, ended: Ended, error: unknown): StepResult {
    this.options.onFailure?.(error instanceof RunnerError ? error.key : 'internal_error');
    return result(request, ended);
  }

  async #removeLeftovers(): Promise<void> {
    for (const name of this.#leftovers) {
      await this.#remove(name);
      this.#leftovers.delete(name);
    }
    // Not there yet is no proof that it will not come: checked again each time, and by the
    // clean-up of the run.
    for (const name of this.#unconfirmed) {
      if (await this.#remove(name)) this.#unconfirmed.delete(name);
    }
  }

  /** Removes a container; when Docker already removes it (409), waits for that to end. */
  async #remove(name: string): Promise<boolean> {
    const deadline = Date.now() + REMOVAL_WAIT_MS;
    for (;;) {
      try {
        return await this.docker.containerRemove(name);
      } catch (error) {
        if (!isConflict(error) || Date.now() > deadline) throw error;
        await new Promise((resolve) => setTimeout(resolve, REMOVAL_POLL_MS));
      }
    }
  }
}

function result(request: StepRequest, ended: Ended): StepResult {
  return {
    api_version: 1,
    step_id: request.step_id,
    ended,
    exit_code: null,
    output: '',
    output_truncated: false,
  };
}
