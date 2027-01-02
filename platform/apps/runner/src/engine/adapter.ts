// The adapter `provex-engine` (#120, ADR-C05): gives a run to the engine in its container, follows it,
// runs the steps it asks for, and stops it. The engine enforces the limits of the contract itself;
// the driver (`agent/drive.ts`) watches them from outside, as for every agent.
//
// Everything here is client data or a key: problems go to `onProblem` as codes only.
import { setTimeout as sleep } from 'node:timers/promises';

import type { PollResponse, RunEvent, StepResult, StopRequest } from '@provex/contracts';
import {
  parseStoredContract,
  parseTenantId,
  runContractEnvelopeBytes,
  type PlatformDatabase,
  type TenantScope,
} from '@provex/core';
import {
  AgentError,
  type AgentAdapter,
  type AgentRunHandle,
  type AgentRunStatus,
  type AgentStopCause,
  type AgentStopReason,
  type StartAgentRun,
} from '@provex/platform-contracts';

import { AgentRunError } from '../agent/errors.js';
import type { DockerClient } from '../docker/client.js';
import { RunnerError } from '../errors.js';
import { runLabels, runNames } from '../names.js';
import { runNetworkHosts } from '../sandbox/hosts.js';
import type { RunnerSettings } from '../settings.js';
import { EngineClient, EngineRefusedCall, EngineSilent } from './client.js';
import {
  ENGINE_EVENTS_REFUSED,
  ENGINE_LOST,
  followEngine,
  killEngine,
  storeQueue,
  type Followed,
  type FollowEngine,
} from './follow.js';
import { parseStepImages, STEP_IMAGES_LABEL } from './step-images.js';
import { StepRunner } from './steps.js';
import { engineTask } from './task.js';

const CALL_MS = 10_000;
/** The engine writes its result just after its last event. */
const RESULT_WAIT_MS = 5_000;
const RESULT_POLL_MS = 100;

export interface EngineAdapterDeps {
  readonly db: PlatformDatabase;
  readonly docker: DockerClient;
  readonly settings: RunnerSettings;
  /** Gets codes only, for the log. */
  readonly onProblem?: (code: string) => void;
  /** For tests. */
  readonly timing?: FollowEngine['timing'];
}

type Step = NonNullable<PollResponse['step']>;

const STOP_REASON: Readonly<Record<AgentStopReason, StopRequest['reason']>> = {
  kill: 'kill',
  cancelled: 'kill',
  budget: 'budget',
  duration: 'duration',
  loop: 'loop',
};

const STOP_CAUSES: readonly string[] = [
  'budget',
  'duration',
  'iterations',
  'loop',
] satisfies AgentStopCause[];

const isStopCause = (reason: string): reason is AgentStopCause => STOP_CAUSES.includes(reason);

/** One started engine. */
class EngineRun {
  readonly #abort = new AbortController();
  #progress: PollResponse['progress'] = { model_calls: 0, tool_calls: 0, gate_steps: 0 };
  #last: RunEvent | undefined;
  #stopping = false;
  #step: { readonly id: number; result?: StepResult } | undefined;
  #ended: Followed | undefined;
  #failure: unknown;
  readonly #following: Promise<void>;

  constructor(
    private readonly deps: EngineAdapterDeps,
    private readonly scope: TenantScope,
    private readonly runId: string,
    private readonly client: EngineClient,
    private readonly steps: StepRunner,
  ) {
    this.#following = followEngine({
      ...this.#input(),
      client,
      signal: this.#abort.signal,
      stopping: () => this.#stopping,
      onAnswer: (answer) => this.#take(answer),
      ...(deps.timing ? { timing: deps.timing } : {}),
    }).then(
      (ended) => {
        this.#ended = ended;
      },
      (error: unknown) => {
        this.#failure = error;
      },
    );
  }

  status(): AgentRunStatus {
    if (this.#failure !== undefined) throw new AgentRunError('events_not_stored');
    const { model_calls, tool_calls, gate_steps } = this.#progress;
    const status = {
      iterations:
        this.#last?.type === 'agent_finished' ? this.#last.payload.iterations : model_calls,
      events: model_calls + tool_calls + gate_steps,
      identicalCalls: 0, // the engine finds loops itself (ADR-C05 D7)
      busy: this.#step !== undefined && this.#step.result === undefined,
    };
    return { ...status, ...this.#outcome() };
  }

  #outcome(): Pick<AgentRunStatus, 'state' | 'stopCause' | 'errorCode'> {
    if (this.#ended === undefined) return { state: 'running' };
    if (this.#ended.outcome === 'aborted') return { state: 'stopped' };
    if (this.#ended.outcome !== 'ended') {
      const lost = this.#ended.outcome === 'lost';
      return { state: 'error', errorCode: lost ? ENGINE_LOST : ENGINE_EVENTS_REFUSED };
    }
    const last = this.#last;
    if (last?.type === 'agent_finished') return { state: 'finished' };
    if (last?.type === 'agent_failed') return { state: 'error', errorCode: last.payload.reason };
    if (last?.type !== 'agent_stopped') return { state: 'error', errorCode: 'contract_rejected' };
    const { reason } = last.payload;
    if (isStopCause(reason)) return { state: 'stopped', stopCause: reason };
    // It stops by itself when nobody polls it any more: without the runner's order it is lost.
    if (reason === 'kill') {
      return this.#stopping ? { state: 'stopped' } : { state: 'error', errorCode: ENGINE_LOST };
    }
    return { state: 'error', errorCode: reason };
  }

  /** No step runs after this. Rejects when the engine or Docker did not take the order. */
  async stop(reason: AgentStopReason): Promise<void> {
    this.#stopping = true;
    const told = await Promise.allSettled([
      this.steps.stop(),
      this.client.stop(STOP_REASON[reason], CALL_MS),
    ]);
    const failed = told.find((one) => one.status === 'rejected');
    if (failed) throw failed.reason;
  }

  /**
   * Ends every process of the run, then stores what the engine had not handed over. Rejects only when
   * a process may still run. The engine does not wait for a step that Docker is slow to end.
   */
  async halt(): Promise<void> {
    this.#stopping = true;
    const [stepsGone, killed] = await Promise.all([
      this.steps.stop().then(
        () => true,
        (error: unknown) => {
          this.#problem(error, 'step_not_removed');
          return false;
        },
      ),
      killEngine(this.#input()),
    ]);
    this.#abort.abort();
    await this.#following;
    if (!stepsGone || !killed) throw new AgentRunError('agent_not_stopped');
    if (this.#failure !== undefined) this.#problem(this.#failure, 'events_not_stored');
    if (this.#ended?.outcome !== 'aborted') return;
    try {
      await storeQueue(this.#input());
    } catch (error) {
      this.#problem(error, 'queue_not_stored');
    }
  }

  /** Undefined without a report, also when the engine does not hand it over. */
  async report(): Promise<string | undefined> {
    try {
      return await this.#report();
    } catch (error) {
      this.#problem(error, 'report_unavailable');
      return undefined;
    }
  }

  async #report(): Promise<string | undefined> {
    const deadline = performance.now() + RESULT_WAIT_MS;
    for (;;) {
      const result = await this.client.result(CALL_MS);
      if (result) return result.outcome === 'succeeded' ? result.report?.text : undefined;
      if (performance.now() >= deadline) return undefined;
      await sleep(RESULT_POLL_MS);
    }
  }

  #input() {
    const { docker, settings } = this.deps;
    return {
      scope: this.scope,
      docker,
      settings,
      runId: this.runId,
      onProblem: (code: string) => this.deps.onProblem?.(code),
    };
  }

  #problem(error: unknown, code: string): void {
    this.deps.onProblem?.(error instanceof RunnerError ? error.key : code);
  }

  #take(answer: PollResponse): void {
    this.#progress = answer.progress;
    this.#last = answer.events.at(-1) ?? this.#last;
    const { step } = answer;
    if (step === null || this.#stopping) return;
    // The same step comes with every poll until the engine has its result.
    if (this.#step?.id !== step.step_id) void this.#run(step);
    else if (this.#step.result) void this.#hand(this.#step.result);
  }

  async #run(step: Step): Promise<void> {
    const current: { id: number; result?: StepResult } = { id: step.step_id };
    this.#step = current;
    try {
      current.result = await this.steps.run(step);
    } catch (error) {
      // Nobody knows how the command ended, so no result is true. Without one the run cannot go on.
      this.#problem(error, 'step_end_unknown');
      await killEngine(this.#input());
      return;
    }
    await this.#hand(current.result);
  }

  async #hand(result: StepResult): Promise<void> {
    try {
      await this.client.stepResult(result, CALL_MS, this.#abort.signal);
    } catch (error) {
      // The next poll brings the step again. A refusal: the engine does not wait for it any more.
      if (!(error instanceof EngineSilent)) this.#problem(error, 'step_result_refused');
    }
  }
}

export class EngineAdapter implements AgentAdapter {
  readonly input = 'texts';
  readonly #runs = new Map<string, EngineRun>();

  constructor(private readonly deps: EngineAdapterDeps) {}

  async startRun({
    contract,
    endpoint,
    model,
    task,
    workingDir,
  }: StartAgentRun): Promise<AgentRunHandle> {
    const { settings } = this.deps;
    const runId = contract.run_id;
    const scope = this.deps.db.forTenant(parseTenantId(contract.tenant_id));
    const stored = await scope.runContracts.getByRunId(runId);
    // The runner verified exactly this contract before it created the sandbox.
    const signed = parseStoredContract(stored?.contract_json);
    if (!stored || signed?.schema_version !== 6) {
      throw new AgentError('invalid_input', { field: 'contract' });
    }
    const sessionKey = endpoint.sessionKey.reveal();
    const client = new EngineClient({ baseUrl: endpoint.baseUrl, sessionKey });
    const steps = await this.#stepsOf(runId, contract.tenant_id);
    try {
      await client.start(
        {
          api_version: 1,
          run_id: runId,
          tenant_id: contract.tenant_id,
          correlation_id: signed.correlation_id,
          envelope: Buffer.from(
            runContractEnvelopeBytes({ contract: signed, signature: stored.signature }),
          ).toString('utf8'),
          public_keys: [...settings.contractPublicKeys],
          virtual_key: model.virtualKey.reveal(),
          model_gateway: new URL(model.baseUrl).host,
          task: engineTask(task),
        },
        CALL_MS,
      );
    } catch (error) {
      if (error instanceof EngineRefusedCall) {
        throw new AgentError(error.status === 401 ? 'unauthorized' : 'invalid_response');
      }
      if (error instanceof EngineSilent) throw new AgentError('network_error');
      throw error;
    }
    this.#runs.set(runId, new EngineRun(this.deps, scope, runId, client, steps));
    return { runId, conversationId: runId, endpoint, workingDir };
  }

  getStatus({ runId }: AgentRunHandle): Promise<AgentRunStatus> {
    const run = this.#runs.get(runId);
    if (!run) return Promise.reject(new AgentError('not_found'));
    return Promise.resolve().then(() => run.status());
  }

  async stop({ runId }: AgentRunHandle, reason: AgentStopReason): Promise<void> {
    await this.#runs.get(runId)?.stop(reason);
  }

  async halt({ runId }: AgentRunHandle): Promise<void> {
    const run = this.#runs.get(runId);
    if (!run) return;
    await run.halt();
    this.#runs.delete(runId);
  }

  async report({ runId }: AgentRunHandle): Promise<string | undefined> {
    return this.#runs.get(runId)?.report();
  }

  async #stepsOf(runId: string, tenantId: string): Promise<StepRunner> {
    const { docker, settings } = this.deps;
    const names = runNames(runId);
    const engineImage = (await docker.containerInspect(names.container))?.Config.Image;
    const info = engineImage === undefined ? undefined : await docker.imageInspect(engineImage);
    if (engineImage === undefined || !info) throw new AgentError('not_found');
    return new StepRunner(
      docker,
      settings,
      {
        names,
        labels: runLabels(settings.instance, runId, tenantId),
        engineImage,
        images: parseStepImages(info.Config?.Labels?.[STEP_IMAGES_LABEL]),
        hosts: settings.sandboxRuntime ? await runNetworkHosts(docker, names.network) : [],
      },
      { onFailure: (code) => this.deps.onProblem?.(code) },
    );
  }
}
