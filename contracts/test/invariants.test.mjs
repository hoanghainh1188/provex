import { test } from 'node:test';
import assert from 'node:assert/strict';
import { INVARIANTS, parseTimestamp } from '../scripts/invariants.mjs';

test('the table holds I1 to I12 in order', () => {
  assert.deepEqual(INVARIANTS.map(([code]) => code), Array.from({ length: 12 }, (_, i) => `I${i + 1}`));
});

// The schema and I2 refuse every contract that breaks I6, so no fixture can show it.
test('I6 alone refuses a missing or repeated action', () => {
  const i6 = Object.fromEntries(INVARIANTS).I6;
  const withActions = (actions) => ({ governance: { action_modes: actions.map((action) => ({ action })) } });
  assert.ok(i6(withActions(['deploy', 'merge', 'open_pr', 'post_comment', 'push_branch'])));
  assert.ok(!i6(withActions(['deploy', 'merge', 'open_pr', 'post_comment'])));
  assert.ok(!i6(withActions(['deploy', 'deploy', 'open_pr', 'post_comment', 'push_branch'])));
});

test('a timestamp that is not a real instant is refused', () => {
  assert.equal(parseTimestamp('1970-01-02T00:00:00.001Z'), 86_400_001);
  assert.ok(parseTimestamp('2028-02-29T23:59:59.999Z') !== null);
  for (const t of ['2026-02-29T00:00:00.000Z', '2026-02-30T00:00:00.000Z', '2026-13-01T00:00:00.000Z',
    '2026-00-10T00:00:00.000Z', '2026-12-27T24:00:00.000Z', '2026-12-27T23:59:60.000Z']) {
    assert.equal(parseTimestamp(t), null, t);
  }
});
