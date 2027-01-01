// The output of a step (issue #128, ADR-C05 D2): stdout and stderr together, at most 4,194,304
// characters, the end is kept, and a cut output is marked.
import { describe, expect, it } from 'vitest';

import { MAX_STEP_OUTPUT_CHARS, StepOutput } from '../../apps/runner/src/index.js';
import { frame } from './stub-docker.js';

function collect(chunks: readonly Buffer[], options = {}) {
  const output = new StepOutput(options);
  for (const chunk of chunks) output.push(chunk);
  return output.end();
}

describe('the output of a step', () => {
  it('joins stdout and stderr in the order Docker wrote them', () => {
    expect(collect([frame('a\n'), frame('b\n', 2), frame('c\n')])).toEqual({
      text: 'a\nb\nc\n',
      truncated: false,
    });
  });

  it('reads frames that are split anywhere', () => {
    const all = Buffer.concat([frame('xin chào\n'), frame('lỗi\n', 2)]);
    for (let size = 1; size < 12; size++) {
      const chunks: Buffer[] = [];
      for (let at = 0; at < all.length; at += size) chunks.push(all.subarray(at, at + size));
      expect(collect(chunks)).toEqual({ text: 'xin chào\nlỗi\n', truncated: false });
    }
  });

  it('replaces bytes that are not UTF-8', () => {
    expect(collect([frame(Buffer.from([0x61, 0xff, 0x62]))]).text).toBe('a\uFFFDb');
  });

  it('keeps the end and marks the cut, counted in characters', () => {
    expect(collect([frame('0123456789')], { maxChars: 10 })).toEqual({
      text: '0123456789',
      truncated: false,
    });
    expect(collect([frame('0123456789'), frame('ab')], { maxChars: 10 })).toEqual({
      text: '23456789ab',
      truncated: true,
    });
    // Four bytes and two UTF-16 units each, one character for the contract.
    expect(collect([frame('😀'.repeat(5))], { maxChars: 3 })).toEqual({
      text: '😀'.repeat(3),
      truncated: true,
    });
  });

  it('never starts inside a character when it drops bytes', () => {
    const output = collect([frame('é'.repeat(50)), frame('z'.repeat(39))], { maxChars: 10 });
    expect(output.text).toBe('z'.repeat(10));
    const cut = collect([frame('x'), frame('😀'.repeat(30))], { maxChars: 20 });
    expect(cut).toEqual({ text: '😀'.repeat(20), truncated: true });
  });

  it('marks an output whose log Docker may have rotated', () => {
    const lines = Array.from({ length: 20 }, () => frame('\n'));
    expect(collect(lines).truncated).toBe(false);
    expect(collect(lines, { logFileBytes: 1000 }).truncated).toBe(true);
  });

  it('holds only the end of a large output in memory', () => {
    const block = frame(Buffer.alloc(16_384, 'x'));
    const output = new StepOutput();
    for (let i = 0; i < 4_000; i++) output.push(block);
    expect(output.heldBytes).toBeLessThan(4 * MAX_STEP_OUTPUT_CHARS + 2 * 16_384);
    const { text, truncated } = output.end();
    expect([text.length, truncated]).toEqual([MAX_STEP_OUTPUT_CHARS, true]);
  });

  it('reads millions of short lines in seconds', () => {
    // 1,000 lines a chunk, as the network delivers them; the quadratic version took minutes.
    const lines = Buffer.concat(Array.from({ length: 1_000 }, () => frame('0123456789\n')));
    const output = new StepOutput();
    const started = Date.now();
    for (let i = 0; i < 3_000; i++) output.push(lines);
    const { text, truncated } = output.end();
    expect([text.length, truncated]).toEqual([MAX_STEP_OUTPUT_CHARS, true]);
    expect(Date.now() - started).toBeLessThan(10_000);
  }, 20_000);
});
