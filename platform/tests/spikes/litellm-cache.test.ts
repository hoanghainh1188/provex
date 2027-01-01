// Spike 1 (#110): the code that judges the thresholds of design/spikes/spike-1-litellm-cache.md.
import { describe, expect, it } from 'vitest';

import { analyze, percentile, type ScenarioPlan } from '../../spikes/litellm-cache/src/analyze.js';
import { breakpoints, checkRequests, checkUsage } from '../../spikes/litellm-cache/src/compare.js';
import type {
  Branch,
  DriverRow,
  RecorderRow,
  SpendRow,
} from '../../spikes/litellm-cache/src/types.js';

const MARK = { type: 'ephemeral' };

function body(turns: number, change: (body: Record<string, unknown>) => void = () => {}): string {
  const messages: unknown[] = [
    { role: 'user', content: [{ type: 'text', text: 'issue', cache_control: MARK }] },
  ];
  for (let i = 1; i < turns; i += 1) {
    messages.push({ role: 'user', content: [{ type: 'text', text: `turn ${i} tok-old` }] });
  }
  const value: Record<string, unknown> = {
    cache_control: MARK,
    messages,
    output_config: { effort: 'high' },
    system: [{ type: 'text', text: 'sys', cache_control: MARK }],
    tools: [{ name: 't', input_schema: { type: 'object' }, cache_control: MARK }],
  };
  change(value);
  return JSON.stringify(value);
}

describe('T1: the request upstream against the request the engine sent', () => {
  const sent = [body(1), body(2)];

  it('lists every breakpoint with its place', () => {
    expect(breakpoints(body(1)).map((b) => b.path)).toEqual([
      'cache_control',
      'messages.0.content.0.cache_control',
      'system.0.cache_control',
      'tools.0.cache_control',
    ]);
  });

  it('passes when only whitespace, key order, escapes and unrelated fields differ', () => {
    const received = sent.map((raw) => {
      const { tools, ...rest } = JSON.parse(raw) as Record<string, unknown>;
      return JSON.stringify({ stream: false, tools, ...rest }, null, 1);
    });
    expect(checkRequests(sent, received)).toEqual([]);
  });

  it.each([
    ['a lost request-level breakpoint', (b: Record<string, unknown>) => delete b.cache_control],
    ['a changed ttl', (b: Record<string, unknown>) => (b.cache_control = { ...MARK, ttl: '1h' })],
    ['a lost effort', (b: Record<string, unknown>) => delete b.output_config],
    [
      'a tool with an added field',
      (b: Record<string, unknown>) =>
        (b.tools = [
          { name: 't', type: 'custom', input_schema: { type: 'object' }, cache_control: MARK },
        ]),
    ],
  ])('fails on %s', (_name, change) => {
    const received = [body(1, (b) => void change(b)), body(2, (b) => void change(b))];
    expect(checkRequests(sent, received)).not.toEqual([]);
  });

  it('fails when the shared prefix of two turns differs in bytes but not in value', () => {
    const second = JSON.parse(sent[1] ?? '') as { system: Record<string, unknown>[] };
    second.system = [{ cache_control: MARK, text: 'sys', type: 'text' }];
    const problems = checkRequests(sent, [sent[0] ?? '', JSON.stringify(second)]);
    expect(problems).toEqual(['turn 2: system is not byte-identical to turn 1']);
  });

  it('fails when a number is written another way in the next turn', () => {
    const raw = (n: string) => `{"messages":[{"role":"user","content":[{"n":${n}}]}]}`;
    expect(checkRequests([raw('1'), raw('1')], [raw('1'), raw('1.0')])).toEqual([
      'turn 2: messages is not byte-identical to turn 1',
    ]);
  });

  it('fails when a request never reached the upstream', () => {
    expect(checkRequests(sent, sent.slice(0, 1))).not.toEqual([]);
  });

  it('T8: accepts exactly the replaced text and nothing else', () => {
    const redaction = { from: 'tok-old', to: '[redacted]' };
    const received = sent.map((raw) => raw.replaceAll('tok-old', '[redacted]'));
    expect(checkRequests(sent, received, redaction)).toEqual([]);
    expect(checkRequests(sent, sent, redaction)).not.toEqual([]);
  });
});

describe('T2: usage through the gateway', () => {
  const usage = {
    input_tokens: 1,
    output_tokens: 2,
    cache_read_input_tokens: 3,
    cache_creation_input_tokens: 9,
    cache_creation: { ephemeral_5m_input_tokens: 4, ephemeral_1h_input_tokens: 5 },
  };
  it('passes on equal numbers, whatever else the gateway adds', () => {
    expect(checkUsage(usage, { ...usage, service_tier: 'standard' })).toEqual([]);
  });
  it('fails on a missing ttl split', () => {
    expect(checkUsage(usage, { ...usage, cache_creation: undefined })).toEqual([
      'cache_creation.ephemeral_5m_input_tokens',
      'cache_creation.ephemeral_1h_input_tokens',
    ]);
  });
});

const PLAN: ScenarioPlan = { id: 'S1', branches: ['a', 'b'], conversations: 2, turns: 2 };

interface Rows {
  driver: DriverRow[];
  recorder: RecorderRow[];
  spend: SpendRow[];
}

/** Two conversations per branch; turn 2 reads 800 of 1,000 tokens from the cache. */
function rows(change: (row: DriverRow) => Partial<DriverRow> = () => ({})): Rows {
  const out: Rows = { driver: [], recorder: [], spend: [] };
  for (const branch of ['a', 'b'] as Branch[]) {
    for (const conversation of [1, 2]) {
      for (const turn of [1, 2]) {
        const read = turn === 1 ? 2400 : 800;
        const usage = {
          input_tokens: 0,
          output_tokens: 1,
          cache_read_input_tokens: read,
          cache_creation_input_tokens: 200,
          cache_creation: { ephemeral_5m_input_tokens: 200, ephemeral_1h_input_tokens: 0 },
        };
        const key = { scenario: 'S1', branch, conversation, turn, attempt: 1 };
        const base: DriverRow = {
          ...key,
          ok: true,
          error: null,
          usage,
          input_cost_pusd: 1000,
          total_cost_pusd: 1100,
          thinking_replayed: 0,
        };
        const row = { ...base, ...change(base) };
        const id = `${branch}${conversation}${turn}`;
        out.driver.push(row);
        out.recorder.push({
          ...key,
          at: '2027-01-01T00:00:00.000Z',
          status: 200,
          duration_ms: 10,
          usage: row.usage,
          message_id: id,
          overhead_ms: branch === 'a' ? null : 20,
          litellm_version: null,
          litellm_retries: null,
        });
        if (branch === 'b') out.spend.push({ message_id: id, spend_pusd: 1100 });
      }
    }
  }
  return out;
}

function verdict(data: Rows, id: string, plan: ScenarioPlan = PLAN): boolean | null | undefined {
  return analyze([plan], data.driver, data.recorder, data.spend).find((v) => v.id === id)?.pass;
}

describe('the thresholds of section 6', () => {
  it('passes when B equals A', () => {
    const data = rows();
    for (const id of ['T3 S1 b', 'T4 S1 b', 'T5 S1 b', 'T6', 'T7']) {
      expect([id, verdict(data, id)]).toEqual([id, true]);
    }
  });

  it('T3 and T4 fail when B misses the cache once more than A', () => {
    const data = rows((row) =>
      row.branch === 'b' && row.turn === 2 && row.usage
        ? {
            usage: {
              ...row.usage,
              cache_read_input_tokens: 0,
              cache_creation_input_tokens: 1000,
            },
          }
        : {},
    );
    expect(verdict(data, 'T3 S1 b')).toBe(false);
    expect(verdict(data, 'T4 S1 b')).toBe(false);
  });

  it('a miss on turn 1 is not a miss', () => {
    const data = rows((row) =>
      row.turn === 1 && row.usage ? { usage: { ...row.usage, cache_read_input_tokens: 0 } } : {},
    );
    expect(verdict(data, 'T4 S1 b')).toBe(true);
  });

  it('T5 allows 2 percent more input cost and no more', () => {
    const cost = (b: number) =>
      verdict(
        rows((row) => (row.branch === 'b' ? { input_cost_pusd: b } : {})),
        'T5 S1 b',
      );
    expect(cost(1020)).toBe(true);
    expect(cost(1021)).toBe(false);
  });

  it('T6 compares the stored spend per conversation, and a missing row is not a pass', () => {
    const data = rows();
    const first = data.spend[0];
    expect(verdict({ ...data, spend: data.spend.slice(1) }, 'T6')).toBeNull();
    if (!first) throw new Error('no spend row');
    const wrong = [{ ...first, spend_pusd: 1200 }, ...data.spend.slice(1)];
    expect(verdict({ ...data, spend: wrong }, 'T6')).toBe(false);
  });

  it('T7 is the p95 of the gateway overhead', () => {
    const data = rows();
    const slow = data.recorder.map((r) => (r.branch === 'b' ? { ...r, overhead_ms: 151 } : r));
    expect(verdict({ ...data, recorder: slow }, 'T7')).toBe(false);
    const none = data.recorder.map((r) => ({ ...r, overhead_ms: null }));
    expect(verdict({ ...data, recorder: none }, 'T7')).toBeNull();
  });

  it('gives no verdict on a scenario with a missing call', () => {
    const data = rows();
    expect(verdict({ ...data, driver: data.driver.slice(0, -1) }, 'T3 S1 b')).toBeNull();
  });

  it('section 7: no conclusion when A itself is under 70 percent', () => {
    const data = rows((row) => (row.usage ? { usage: { ...row.usage, input_tokens: 5000 } } : {}));
    expect(verdict(data, 'A S1')).toBe(false);
  });
});

describe('S5: real thinking blocks sent back', () => {
  const plan: ScenarioPlan = { ...PLAN, id: 'S5' };
  const s5 = (change: (row: DriverRow) => Partial<DriverRow>): Rows => {
    const data = rows((row) => ({ thinking_replayed: row.turn === 2 ? 1 : 0, ...change(row) }));
    return { ...data, driver: data.driver.map((row) => ({ ...row, scenario: 'S5' })) };
  };
  const refused = {
    ok: false,
    usage: null,
    error: { class: 'Api', status: 400, kind: 'x', retryable: false, retry_after_s: null },
  };

  it('passes when no call failed and a thinking block was sent back', () => {
    expect(
      verdict(
        s5(() => ({})),
        'S5',
        plan,
      ),
    ).toBe(true);
  });
  it('proves nothing when the model never returned a thinking block', () => {
    expect(
      verdict(
        s5(() => ({ thinking_replayed: 0 })),
        'S5',
        plan,
      ),
    ).toBeNull();
  });
  it('fails when only B is refused, and is undecided when A is refused too', () => {
    const last = (row: DriverRow) => row.turn === 2 && row.conversation === 2;
    const onlyB = s5((row) => (last(row) && row.branch === 'b' ? refused : {}));
    expect(verdict(onlyB, 'S5', plan)).toBe(false);
    expect(
      verdict(
        s5((row) => (last(row) ? refused : {})),
        'S5',
        plan,
      ),
    ).toBeNull();
  });
});

describe('percentile', () => {
  it('is the nearest rank', () => {
    const values = Array.from({ length: 100 }, (_, i) => 100 - i);
    expect(percentile(values, 95)).toBe(95);
    expect(percentile([7], 95)).toBe(7);
  });
});
