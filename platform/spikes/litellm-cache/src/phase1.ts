// Phase 1 (plan, section 5): what the gateway does to a request, to `usage` and to errors, against a
// fake upstream. Free, no real key. Writes results/phase1-<variant>.json.
//
//   node dist/phase1.js [variant]
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkRequests, checkUsage } from './compare.js';
import { interruptSignal } from './interrupt.js';
import {
  moveAutomaticBreakpoint,
  PORTS,
  REDACTION,
  startGuardrail,
  startRecorder,
  startUpstream,
  stop,
  type GuardrailMode,
  type UpstreamMode,
} from './servers.js';
import { buildDriver, runDriver, SPIKE_DIR, Stack, VARIANTS } from './stack.js';
import type { Branch, CallKey, DriverRow, RecorderRow } from './types.js';

const FAKE_KEY = 'fake-provider-key';
const TURNS = 10;
const TINY_BUDGET = 0.000001;

interface Check {
  readonly id: string;
  readonly pass: boolean;
  readonly problems: readonly string[];
}

const variantName = process.argv[2] ?? 'base';
const variant = VARIANTS[variantName];
if (!variant) throw new Error(`unknown variant; known: ${Object.keys(VARIANTS).join(', ')}`);

const signal = interruptSignal();
const executable = await buildDriver();
const folder = await mkdtemp(join(tmpdir(), 'provex-spike-'));
const sent: { key: CallKey; body: string }[] = [];
const rows: RecorderRow[] = [];
const checks: Check[] = [];
const errors: Record<string, unknown>[] = [];
let version: string | null = null;

const upstream = await startUpstream(PORTS.upstream);
const guardrail = await startGuardrail(PORTS.guardrail);
const recorder = await startRecorder(PORTS.recorder, {
  targets: {
    a: `http://127.0.0.1:${PORTS.upstream}`,
    b: `http://127.0.0.1:${PORTS.b}`,
    c: `http://127.0.0.1:${PORTS.c}`,
  },
  onRow: (row) => {
    rows.push(row);
    version = row.litellm_version ?? version;
  },
  ...(variant.moveBreakpoint ? { rewrite: moveAutomaticBreakpoint } : {}),
  onSent: (key, body) => sent.push({ key, body }),
});
const stack = new Stack({
  upstream: `http://host.docker.internal:${PORTS.upstream}`,
  providerKey: FAKE_KEY,
  variant,
});

let runs = 0;
/** One scenario on one branch. Calls are sequential, so the n-th sent is the n-th received. */
async function drive(branch: Branch, scenario: string, gatewayKey: string): Promise<DriverRow[]> {
  sent.length = 0;
  rows.length = 0;
  upstream.received.length = 0;
  guardrail.calls = 0;
  runs += 1;
  // A folder per run: the driver counts the (made-up) cost of every file next to its output.
  const output = join(await mkdtemp(join(folder, 'run-')), `${runs}.driver.jsonl`);
  const options = { branches: [branch], scenarios: [scenario], directKey: FAKE_KEY, gatewayKey };
  await runDriver({ executable, output, signal, ...options });
  const text = await readFile(output, 'utf8');
  return text
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as DriverRow);
}

async function conversation(
  branch: Branch,
  ttl: '5m' | '1h',
  mode: GuardrailMode | null,
  key: string,
): Promise<void> {
  if (mode) guardrail.mode = mode;
  const driver = await drive(branch, `P1-${ttl}`, key);
  const name = [branch, ttl, ...(mode ? [`guardrail ${mode}`] : [])].join(' ');
  const answered = driver.filter((row) => row.ok).length;
  const calls = upstream.received.length;
  const counts = [
    ...(answered === TURNS && calls === TURNS
      ? []
      : [`${answered} answers, ${calls} upstream calls`]),
  ];
  const problems = checkRequests(
    sent.map((entry) => entry.body),
    upstream.received.map((entry) => entry.body),
    mode === 'replace' ? REDACTION : undefined,
  );
  const usage = rows.flatMap((row, index) =>
    checkUsage(upstream.received[index]?.usage, row.usage).map(
      (path) => `turn ${index + 1}: ${path} differs`,
    ),
  );
  const add = (id: string, found: readonly string[]): void => {
    checks.push({ id: `${id} ${name}`, pass: found.length === 0, problems: found });
  };
  add(mode === 'replace' ? 'T8' : 'T1', [...counts, ...problems]);
  add('T2', [...counts, ...usage]);
  // Not a threshold of the plan: a guardrail that is skipped cannot enforce anything (D10).
  if (mode) {
    const calls = guardrail.calls;
    add('guardrail sees every call', calls === TURNS ? [] : [`called ${calls} times in ${TURNS}`]);
  }
}

async function errorCase(
  branch: Branch,
  name: string,
  mode: UpstreamMode,
  key: string,
  retryable: boolean | null,
): Promise<void> {
  upstream.mode = mode;
  const [row] = await drive(branch, 'ERROR', key);
  upstream.mode = 'ok';
  const error = row?.error ?? null;
  const pass = retryable === null ? row?.ok === true : error?.retryable === retryable;
  const upstreamCalls = upstream.received.length;
  errors.push({
    case: name,
    branch,
    status: rows[0]?.status,
    upstream_calls: upstreamCalls,
    error,
  });
  checks.push({
    id: `T9 ${branch} ${name}`,
    pass,
    problems: pass ? [] : [`retryable is ${String(error?.retryable ?? null)}`],
  });
}

async function measure(): Promise<void> {
  const key = await stack.createKey(5);
  for (const ttl of ['5m', '1h'] as const) {
    await conversation('b', ttl, null, key);
    for (const mode of ['none', 'echo', 'replace'] as const) {
      await conversation('c', ttl, mode, key);
    }
  }
  guardrail.mode = 'echo';
  for (const branch of ['a', 'b', 'c'] as const) {
    await errorCase(branch, '429', '429', key, true);
    await errorCase(branch, 'ok after 429', 'ok', key, null);
    await errorCase(branch, '529', '529', key, true);
    await errorCase(branch, '400', '400', key, false);
    await errorCase(branch, 'ok after errors', 'ok', key, null);
  }
  const poor = await stack.createKey(TINY_BUDGET);
  await errorCase('b', 'first call of a tiny budget', 'ok', poor, null);
  await stack.waitForCharge(TINY_BUDGET);
  await errorCase('b', 'budget used up', 'ok', poor, false);
  await errorCase('c', 'budget used up', 'ok', poor, false);
}

try {
  await stack.up();
  await measure();
  const result = { variant: variantName, litellm_version: version, checks, errors };
  const file = join(SPIKE_DIR, 'results', `phase1-${variantName}.json`);
  await writeFile(file, `${JSON.stringify(result, null, 2)}\n`);
  for (const check of checks) {
    console.log(
      `${check.pass ? 'pass' : 'FAIL'}  ${check.id}  ${check.problems.slice(0, 3).join('; ')}`,
    );
  }
} finally {
  await stack.down();
  await stop(recorder, upstream.server, guardrail.server);
  await rm(folder, { recursive: true });
}
