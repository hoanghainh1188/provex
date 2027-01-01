// Phases 0 and 2 (plan, section 5): the real Claude API. Started by live.sh, by a person, never by an
// agent: SPIKE_KEY_A holds the real provider key. Writes numbers, codes and ids to results/live/.
//
//   node dist/live.js phase0 | phase2 | rerun <scenario>
// Free, without a key:
//   node dist/live.js rehearse phase0 | phase2     (fake upstream; results thrown away)
//   node dist/live.js analyze <run>                (judges the files of a run again)
//   node dist/live.js cleanup                      (removes containers a killed run left behind)
import { appendFileSync, existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { analyze, guardrailVerdict, latency, type ScenarioPlan, type Verdict } from './analyze.js';
import { interruptSignal } from './interrupt.js';
import { PLANS } from './plans.js';
import { PORTS, startGuardrail, startRecorder, startUpstream, stop } from './servers.js';
import { buildDriver, runDriver, SPIKE_DIR, Stack, VARIANTS } from './stack.js';
import type { DriverRow, RecorderRow, SpendRow } from './types.js';

const CLAUDE_API = 'https://api.anthropic.com';
const KEY_BUDGET_USD = 5;
/** The fix step that passed phase 1 (README.md). */
const VARIANT = 'step3-newest';
const LIVE_FOLDER = join(SPIKE_DIR, 'results', 'live');

/** The scenarios of a phase; none for phase 0. */
function plansFor(phase: string | undefined, scenario: string | undefined): ScenarioPlan[] {
  if (phase === 'phase0') return [];
  if (phase === 'phase2') return [...PLANS];
  const plan = PLANS.find((candidate) => candidate.id === scenario);
  if (phase === 'rerun' && plan) return [plan];
  throw new Error('usage: live.sh phase0 | phase2 | rerun <S1..S5>');
}

async function readRows<Row>(file: string): Promise<Row[]> {
  const text = existsSync(file) ? await readFile(file, 'utf8') : '';
  return text
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as Row);
}

/** Phase 0: what one request per branch has to show. */
function smoke(
  driver: readonly DriverRow[],
  recorder: readonly RecorderRow[],
  spend: readonly SpendRow[],
): Verdict[] {
  const through = recorder.filter((row) => row.branch !== 'a' && row.status === 200);
  return [
    ...(['a', 'b', 'c'] as const).map((branch) => {
      const last = driver.filter((row) => row.branch === branch).at(-1);
      const detail = last?.error ? `${last.error.class} ${last.error.status ?? ''}` : 'answered';
      return { id: `call ${branch}`, pass: last?.ok === true, detail: last ? detail : 'not sent' };
    }),
    {
      id: 'overhead header',
      pass: through.length > 0 && through.every((row) => row.overhead_ms !== null),
      detail: through.map((row) => `${row.branch} ${row.overhead_ms} ms`).join(', '),
    },
    {
      id: 'stored cost',
      pass: through.length > 0 && spend.length === through.length,
      detail: `${spend.length} of ${through.length} calls`,
    },
  ];
}

/** Judges what the files of a run hold, writes the verdicts next to them and prints them. */
async function judge(
  run: string,
  plans: readonly ScenarioPlan[],
  guardrailCalls: number | null,
): Promise<void> {
  const driver = await readRows<DriverRow>(`${run}.driver.jsonl`);
  const recorder = await readRows<RecorderRow>(`${run}.recorder.jsonl`);
  const spend = await readRows<SpendRow>(`${run}.spend.jsonl`);
  const verdicts = [
    ...(plans.length > 0
      ? analyze(plans, driver, recorder, spend)
      : smoke(driver, recorder, spend)),
    ...(recorder.some((row) => row.branch === 'c')
      ? [guardrailVerdict(guardrailCalls, recorder)]
      : []),
  ];
  const times = latency(recorder);
  const result = { variant: VARIANT, guardrail_calls: guardrailCalls, verdicts, latency: times };
  await writeFile(`${run}.verdicts.json`, `${JSON.stringify(result, null, 2)}\n`);
  for (const { id, pass, detail } of verdicts) {
    console.log(`${pass === null ? 'OPEN' : pass ? 'pass' : 'FAIL'}  ${id}  ${detail}`);
  }
  for (const line of times) console.log(`time  ${line}`);
}

/** Judges the files of an earlier run again. The guardrail's count comes from its verdicts. */
async function judgeAgain(name: string | undefined): Promise<void> {
  const [phase, scenario] = name?.split('-') ?? [];
  const run = join(LIVE_FOLDER, name ?? '');
  if (!name || !existsSync(`${run}.driver.jsonl`)) {
    throw new Error('usage: analyze <run>, e.g. phase2-1');
  }
  const verdicts = `${run}.verdicts.json`;
  const before = existsSync(verdicts)
    ? (JSON.parse(await readFile(verdicts, 'utf8')) as { guardrail_calls: number | null })
    : null;
  await judge(run, plansFor(phase, scenario), before?.guardrail_calls ?? null);
}

async function nextRun(folder: string, name: string): Promise<string> {
  await mkdir(folder, { recursive: true });
  let number = 1;
  while (existsSync(join(folder, `${name}-${number}.driver.jsonl`))) number += 1;
  return join(folder, `${name}-${number}`);
}

async function remove(stack: Stack): Promise<void> {
  console.log('removing LiteLLM');
  try {
    await stack.down();
  } catch {
    console.error('LiteLLM may still be running, with the key. Run: node dist/live.js cleanup');
    process.exitCode = 1;
  }
}

async function measure(
  phase: string | undefined,
  scenario: string | undefined,
  providerKey: string,
  rehearsal: boolean,
): Promise<void> {
  const signal = interruptSignal();
  const plans = plansFor(phase, scenario);
  const folder = rehearsal ? await mkdtemp(join(tmpdir(), 'provex-rehearsal-')) : LIVE_FOLDER;
  const run = await nextRun(folder, [phase, scenario].filter(Boolean).join('-'));
  const executable = await buildDriver();
  const guardrail = await startGuardrail(PORTS.guardrail);
  const fake = rehearsal ? await startUpstream(PORTS.upstream) : null;
  const recorder = await startRecorder(PORTS.recorder, {
    targets: {
      a: fake ? `http://127.0.0.1:${PORTS.upstream}` : CLAUDE_API,
      b: `http://127.0.0.1:${PORTS.b}`,
      c: `http://127.0.0.1:${PORTS.c}`,
    },
    onRow: (row) => appendFileSync(`${run}.recorder.jsonl`, `${JSON.stringify(row)}\n`),
  });
  const upstream = fake ? `http://host.docker.internal:${PORTS.upstream}` : CLAUDE_API;
  const stack = new Stack({ upstream, providerKey, variant: VARIANTS[VARIANT] ?? {} });
  try {
    signal.throwIfAborted();
    console.log('starting LiteLLM (about half a minute)');
    await stack.up();
    const gatewayKey = await stack.createKey(KEY_BUDGET_USD);
    signal.throwIfAborted();
    try {
      await runDriver({
        executable,
        output: `${run}.driver.jsonl`,
        branches: ['a', 'b', 'c'],
        scenarios: plans.length > 0 ? plans.map((plan) => plan.id) : ['SMOKE'],
        directKey: providerKey,
        gatewayKey,
        signal,
      });
    } finally {
      // Also after a stop: the calls so far are paid for, and the stored costs go with the stack.
      console.log('reading the costs LiteLLM stored');
      const rows = await readRows<RecorderRow>(`${run}.recorder.jsonl`);
      const paid = rows.filter((row) => row.branch !== 'a' && row.status === 200);
      const spend = await stack.spend(paid.flatMap((row) => row.message_id ?? []));
      const lines = spend.map((row) => `${JSON.stringify(row)}\n`);
      await writeFile(`${run}.spend.jsonl`, lines.join(''));
      await judge(run, plans, guardrail.calls);
    }
  } finally {
    await remove(stack);
    await stop(recorder, guardrail.server, ...(fake ? [fake.server] : []));
    if (rehearsal) await rm(folder, { recursive: true });
  }
}

const providerKey = process.env.SPIKE_KEY_A;
delete process.env.SPIKE_KEY_A;
const [command, first, second] = process.argv.slice(2);
if (command === 'analyze') {
  await judgeAgain(first);
} else if (command === 'cleanup') {
  // Compose wants every variable set, even to remove.
  await remove(new Stack({ upstream: 'none', providerKey: 'none', variant: {} }));
} else if (command === 'rehearse') {
  await measure(first, second, 'fake-provider-key', true);
} else {
  plansFor(command, first);
  if (!providerKey) throw new Error('SPIKE_KEY_A is empty; start this with live.sh');
  await measure(command, first, providerKey, false);
}
