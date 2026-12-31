import assert from 'node:assert/strict';
import { test } from 'node:test';
import { move, problems, target } from './move-issues.mjs';

const issue = (number, more = {}) => ({
  number, title: `Issue ${number}`, body: 'Text', state: 'open', state_reason: null, labels: [{ name: 'bug' }],
  milestone: { title: 'M0' }, created_at: '2026-12-01T00:00:00Z', comments: 0, ...more,
});
const pull = (number, more = {}) => issue(number, {
  title: 'Private title', body: 'Private body', state: 'closed', pull_request: { merged_at: '2026-12-02T00:00:00Z' }, ...more,
});

/**
 * A small GitHub: numbers items in one row. It fails after `failAfter` writes; with `lost` the last
 * write is done and only its answer is lost. With `stale` the issue list never shows new items.
 */
function fake(items, { isPrivate = true, failAfter = Infinity, lost = false, stale = false } = {}) {
  const comments = { old: { 3: [{ created_at: '2026-12-03T00:00:00Z', body: 'one' }, { created_at: '2026-12-04T00:00:00Z', body: 'two' }] }, new: {} };
  const state = { issues: [], labels: [{ name: 'bug' }], milestones: [], writes: 0, failAfter, comments: comments.new };
  const api = (method, path, body) => {
    const [, owner, repo, kind, number, sub] = /^repos\/([^/]+)\/([^/?]+)\/?([a-z]+)?\/?(\d+)?\/?([a-z]+)?/.exec(path);
    assert.equal(owner, 'o');
    if (method === 'GET') {
      if (!kind) return [{ private: isPrivate }];
      if (sub) return comments[repo][number] ?? [];
      if (number) {
        if (!state.issues[number - 1]) throw new Error('gh: Not Found (HTTP 404)');
        return [{ ...state.issues[number - 1] }];
      }
      if (stale && repo === 'new' && kind === 'issues') return [];
      if (repo === 'old') return { issues: [...items], labels: [{ name: 'bug', color: '1' }, { name: 'adr', color: '2' }], milestones: [{ number: 4, title: 'M0', state: 'open' }] }[kind];
      return state[kind].map((entry) => ({ ...entry, comments: comments.new[entry.number]?.length ?? 0 }));
    }
    assert.equal(repo, 'new', 'the old repository is never written');
    if (state.writes >= state.failAfter && !lost) throw new Error('network');
    const answer = apply(method, kind, number, sub, body);
    state.writes += 1;
    if (state.writes > state.failAfter) throw new Error('network');
    return answer;
  };
  const apply = (method, kind, number, sub, body) => {
    if (method === 'PATCH') return Object.assign(state.issues[number - 1], body);
    if (sub) return (comments.new[number] ??= []).push(body);
    const entry = { number: state[kind].length + 1, state: 'open', comments: 0, ...body };
    state[kind].push(entry);
    return entry;
  };
  return { api, state };
}
const run = (api, apply = true) => move({ from: 'o/old', to: 'o/new', apply, api, pause: async () => {}, log: () => {} });
const items = [issue(1, { state: 'closed', state_reason: 'completed' }), pull(2), issue(3, { comments: 2 })];

test('keeps the numbers, states, labels, milestones and comments', async () => {
  const { api, state } = fake(items);
  await run(api);
  assert.deepEqual(state.issues.map(({ number, state: s }) => [number, s]), [[1, 'closed'], [2, 'closed'], [3, 'open']]);
  assert.deepEqual(state.issues[2].labels, ['bug']);
  assert.equal(state.issues[2].milestone, 1);
  assert.deepEqual(state.labels.map((label) => label.name), ['bug', 'adr', 'moved-pr']);
  assert.deepEqual(state.comments[3].map(({ body }) => body.split('\n').at(-1)), ['one', 'two']);
});

test('a placeholder shows no text of the pull request', () => {
  assert.doesNotMatch(JSON.stringify(target(pull(2), [])), /Private/);
  assert.match(target(pull(2, { pull_request: { merged_at: null } }), []).body, /without a merge/);
});

test('without --apply nothing is written', async () => {
  const { api, state } = fake(items);
  await run(api, false);
  assert.equal(state.writes, 0);
});

test('a run that failed at any point is finished by the next one', async () => {
  const whole = fake(items);
  await run(whole.api);
  for (const mode of [{}, { lost: true }, { lost: true, stale: true }]) {
    for (let failAfter = 0; failAfter < whole.state.writes; failAfter += 1) {
      const { api, state } = fake(items, { failAfter, ...mode });
      await assert.rejects(run(api), /network/);
      state.failAfter = Infinity;
      await run(api);
      assert.deepEqual(state, whole.state);
    }
  }
});

test('refuses a public target, a gap, an open pull request and a target with other content', async () => {
  const { api, state } = fake(items, { isPrivate: false });
  await assert.rejects(run(api), /not private/);
  assert.equal(state.writes, 0);
  assert.deepEqual(problems([issue(1), issue(3)], [], true), ['number 2 is missing in the old repository']);
  assert.deepEqual(problems([pull(1, { state: 'open' })], [], true), ['pull request 1 is still open']);
  assert.deepEqual(problems([issue(1)], [issue(1, { title: 'Other' })], true), ['number 1 of the new repository is something else']);
});

test('stops when something else took a number', async () => {
  const { api } = fake(items);
  const shifted = (method, path, body) => {
    const answer = api(method, path, body);
    return method === 'POST' && path.endsWith('/issues') ? { ...answer, number: answer.number + 1 } : answer;
  };
  await assert.rejects(run(shifted), /1 became 2/);
});
