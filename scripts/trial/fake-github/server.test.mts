import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { createFakeGitHub } from './server.mts';

const BRANCH = 'agent/issue-1';

/** A bare repository with `main` and one agent branch that adds a line with HTML in it. */
function makeRemote(t: TestContext): string {
  const root = mkdtempSync(join(tmpdir(), 'provex-trial-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const work = join(root, 'work');
  const bare = join(root, 'fork.git');
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', work, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args]);
  execFileSync('git', ['init', '-q', '-b', 'main', work]);
  writeFileSync(join(work, 'a.txt'), 'old\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'first');
  git('switch', '-q', '-c', BRANCH);
  writeFileSync(join(work, 'a.txt'), 'new <b>\n');
  git('commit', '-q', '-a', '-m', 'fix: runes');
  execFileSync('git', ['clone', '-q', '--bare', work, bare]);
  return bare;
}

async function start(t: TestContext) {
  const remote = makeRemote(t);
  const server = createFakeGitHub({ remote, log: () => {} });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const root = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const sha = (ref: string) =>
    execFileSync('git', ['-C', remote, 'rev-parse', `refs/heads/${ref}`], { encoding: 'utf8' }).trim();
  const get = async (path: string) => {
    const response = await fetch(root + path);
    return { status: response.status, body: (await response.json()) as any };
  };
  const text = async (path: string) => {
    const response = await fetch(root + path);
    return { status: response.status, type: response.headers.get('content-type'), body: await response.text() };
  };
  const post = async (path: string, value: unknown, headers: Record<string, string> = {}) => {
    const response = await fetch(root + path, { method: 'POST', body: JSON.stringify(value), headers });
    return { status: response.status, body: (await response.json()) as any };
  };
  return { root, sha, get, text, post };
}

const REPO = '/repos/demo-org/demo';
const PROJECT = '/api/v4/projects/demo-org%2Fdemo';
const PULL = { title: 'fix: <runes>', head: BRANCH, base: 'main', body: 'It "works"', draft: true };
const MERGE = { title: 'fix: runes', source_branch: BRANCH, target_branch: 'main', description: 'It works' };

test('GitHub: serves issue 1 and nothing else', async (t) => {
  const { root, get } = await start(t);
  const issue = await get(`${REPO}/issues/1`);
  assert.equal(issue.status, 200);
  assert.equal(issue.body.number, 1);
  assert.equal(issue.body.title, 'Truncate cuts multi-byte characters in half');
  assert.match(issue.body.body, /Xin chào thế giới/);
  assert.equal(issue.body.html_url, `${root}/demo-org/demo/issues/1`);
  assert.deepEqual(await get(`${REPO}/issues/2`), { status: 404, body: { message: 'Not Found' } });
});

test('GitHub: a job opens a PR, numbered from 100, with the head of the pushed branch', async (t) => {
  const { root, sha, get, post } = await start(t);
  assert.equal((await get(`${REPO}/pulls/100`)).status, 404);
  assert.deepEqual(await post(`${REPO}/pulls`, PULL), {
    status: 201,
    body: { number: 100, html_url: `${root}/demo-org/demo/pull/100` },
  });
  assert.deepEqual((await get(`${REPO}/pulls/100`)).body, {
    number: 100,
    html_url: `${root}/demo-org/demo/pull/100`,
    state: 'open',
    head: { ref: BRANCH, sha: sha(BRANCH), repo: { full_name: 'demo-org/demo' } },
    base: { ref: 'main' },
  });
  assert.equal((await post(`${REPO}/pulls`, PULL)).body.number, 101);
});

test('GitHub: comments of the agent are listed on their issue only', async (t) => {
  const { root, get, post } = await start(t);
  const made = await post(`${REPO}/issues/1/comments`, { body: 'Opened a PR' });
  assert.deepEqual(made, { status: 201, body: { id: 1, html_url: `${root}/demo-org/demo/issues/1#c1` } });
  const [comment] = (await get(`${REPO}/issues/1/comments`)).body;
  assert.deepEqual(comment.user, { login: 'aegis-bot', type: 'Bot' });
  assert.equal(comment.author_association, 'NONE');
  assert.equal(comment.body, 'Opened a PR');
  assert.match(comment.created_at, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
  assert.deepEqual((await get(`${REPO}/issues/2/comments`)).body, []);
});

test('GitHub: a review with a line comment comes from the reviewer, who may write', async (t) => {
  const { get, post } = await start(t);
  const review = {
    event: 'REQUEST_CHANGES',
    body: 'Keep runes',
    comments: [{ path: 'a.txt', line: 1, body: 'Why?' }],
  };
  assert.equal((await post(`${REPO}/pulls/100/reviews`, review)).status, 404);
  await post(`${REPO}/pulls`, PULL);
  assert.deepEqual(await post(`${REPO}/pulls/100/reviews`, review), { status: 200, body: { id: 1 } });

  const [listed] = (await get(`${REPO}/pulls/100/reviews`)).body;
  assert.equal(listed.state, 'CHANGES_REQUESTED');
  assert.equal(listed.body, 'Keep runes');
  assert.deepEqual(listed.user, { login: 'reviewer', type: 'User' });
  assert.equal(listed.author_association, 'OWNER');
  const [line] = (await get(`${REPO}/pulls/100/comments`)).body;
  assert.deepEqual([line.path, line.line, line.body], ['a.txt', 1, 'Why?']);

  assert.deepEqual((await get(`${REPO}/collaborators/reviewer/permission`)).body, { permission: 'admin' });
  assert.equal((await get(`${REPO}/collaborators/mallory/permission`)).status, 404);
});

test('GitHub: run 77 is a failed run on main, with its job and log', async (t) => {
  const { sha, get, text } = await start(t);
  const run = (await get(`${REPO}/actions/runs/77`)).body;
  assert.deepEqual([run.id, run.name, run.head_branch, run.conclusion], [77, 'test', 'main', 'failure']);
  assert.equal(run.head_sha, sha('main'));
  const { jobs } = (await get(`${REPO}/actions/runs/77/jobs`)).body;
  assert.deepEqual(jobs[0].steps[1], { name: 'go test ./...', conclusion: 'failure' });
  const log = await text(`${REPO}/actions/jobs/1/logs`);
  assert.equal(log.type, 'text/plain; charset=utf-8');
  assert.match(log.body, /--- FAIL: TestTruncateKeepsWholeRunes/);
  assert.match(log.body, /"Xin ch\\xc3…"/);
  assert.equal((await get(`${REPO}/actions/runs/78`)).status, 404);
});

test('GitHub: the pages show the PR and the issue, with all text escaped', async (t) => {
  const { text, post } = await start(t);
  await post(`${REPO}/pulls`, PULL);
  await post(`${REPO}/pulls/100/reviews`, { event: 'COMMENT', body: '<i>', comments: [] });
  await post(`${REPO}/issues/100/comments`, { body: "it's <done>" });
  const page = await text('/demo-org/demo/pull/100');
  assert.equal(page.type, 'text/html; charset=utf-8');
  assert.match(page.body, /<h1>fix: &lt;runes&gt; #100<\/h1>/);
  assert.match(page.body, / \(draft\)/);
  assert.match(page.body, /It &quot;works&quot;/);
  assert.match(page.body, /<span class="add">\+new &lt;b&gt;<\/span>/);
  assert.match(page.body, /<span class="del">-old<\/span>/);
  assert.match(page.body, /fix: runes/);
  assert.match(page.body, /COMMENTED: &lt;i&gt;/);
  assert.match(page.body, /it&#x27;s &lt;done&gt;/);

  await post(`${REPO}/issues/1/comments`, { body: 'PR 100' });
  const issue = await text('/demo-org/demo/issues/1');
  assert.match(issue.body, /<h2>Comments<\/h2><pre>PR 100<\/pre>/);
  assert.equal((await text('/demo-org/demo/pull/101')).status, 404);
});

test('GitLab: issue, merge request, notes and page', async (t) => {
  const { root, sha, get, text, post } = await start(t);
  const issue = (await get(`${PROJECT}/issues/1`)).body;
  assert.equal(issue.iid, 1);
  assert.match(issue.description, /runes/);
  assert.equal(issue.web_url, `${root}/demo-org/demo/-/issues/1`);

  assert.equal((await get(`${PROJECT}/merge_requests/1`)).status, 404);
  assert.deepEqual(await post(`${PROJECT}/merge_requests`, MERGE), {
    status: 201,
    body: { iid: 1, web_url: `${root}/demo-org/demo/-/merge_requests/1` },
  });
  assert.deepEqual((await get(`${PROJECT}/merge_requests/1`)).body, {
    iid: 1,
    web_url: `${root}/demo-org/demo/-/merge_requests/1`,
    state: 'opened',
    source_branch: BRANCH,
    target_branch: 'main',
    sha: sha(BRANCH),
    source_project_id: 7,
    target_project_id: 7,
  });

  const note = { body: 'Why?\n\n/aegis fix', path: 'a.txt', line: 1 };
  await post(`${PROJECT}/merge_requests/1/notes`, note, { 'X-Trial-User': 'reviewer' });
  await post(`${PROJECT}/merge_requests/1/notes`, { body: 'Done' });
  const notes = (await get(`${PROJECT}/merge_requests/1/notes`)).body;
  assert.deepEqual(notes[0].author, { id: 42, username: 'reviewer', bot: false });
  assert.deepEqual(notes[0].position, { new_path: 'a.txt', new_line: 1 });
  assert.equal(notes[0].system, false);
  assert.equal(notes[1].author.username, 'aegis-bot');
  assert.equal('position' in notes[1], false);

  assert.equal((await post(`${PROJECT}/issues/1/notes`, { body: 'Opened <MR>' })).status, 201);
  const page = await text('/demo-org/demo/-/merge_requests/1');
  assert.match(page.body, /<h1>fix: runes !1<\/h1>/);
  assert.match(page.body, /reviewer a\.txt:1: Why\?/);
  assert.match(page.body, /Opened &lt;MR&gt;/);
  assert.match(page.body, /\+new &lt;b&gt;/);
});

test('GitLab: the failed pipeline and the members', async (t) => {
  const { sha, get, text } = await start(t);
  const pipeline = (await get(`${PROJECT}/pipelines/77`)).body;
  assert.deepEqual([pipeline.id, pipeline.status, pipeline.ref, pipeline.sha], [77, 'failed', 'main', sha('main')]);
  assert.equal((await get(`${PROJECT}/pipelines/77/jobs`)).body[0].name, 'go-test');
  assert.match((await text(`${PROJECT}/jobs/1/trace`)).body, /FAIL/);
  assert.deepEqual((await get(`${PROJECT}/members/all/42`)).body, { id: 42, access_level: 40 });
  assert.equal((await get(`${PROJECT}/members/all/99`)).status, 404);
});

test('a branch that was not pushed has an empty sha', async (t) => {
  const { get, post } = await start(t);
  await post(`${REPO}/pulls`, { ...PULL, head: 'agent/none' });
  assert.equal((await get(`${REPO}/pulls/100`)).body.head.sha, '');
});

test('a line that is not a positive integer is refused, and nothing is stored', async (t) => {
  const { get, post } = await start(t);
  await post(`${REPO}/pulls`, PULL);
  await post(`${PROJECT}/merge_requests`, MERGE);
  for (const line of [9.5, 0, null, '9']) {
    const comments = [{ path: 'a.txt', line, body: 'c' }];
    assert.equal((await post(`${REPO}/pulls/100/reviews`, { body: 'r', comments })).status, 400);
    const note = { body: 'n', path: 'a.txt', line };
    assert.equal((await post(`${PROJECT}/merge_requests/1/notes`, note)).status, 400);
  }
  assert.deepEqual((await get(`${REPO}/pulls/100/reviews`)).body, []);
  assert.deepEqual((await get(`${PROJECT}/merge_requests/1/notes`)).body, []);
});

test('a bad request gets an answer and the server keeps running', async (t) => {
  const { root, get, post } = await start(t);
  const bad = await fetch(`${root}${REPO}/pulls`, { method: 'POST', body: '{not json' });
  assert.equal(bad.status, 400);
  assert.equal((await post(`${REPO}/pulls`, { title: 'no branches' })).status, 400);
  assert.equal((await post(`${REPO}/pulls`, { ...PULL, head: '--output=/tmp/x' })).status, 400);
  assert.equal((await fetch(`${root}/api/v4/projects/%E0%A4%A/issues/1`)).status, 400);
  assert.equal((await get(`${REPO}/issues/abc`)).status, 404);
  assert.equal((await get('/')).status, 404);
  assert.equal((await fetch(`${root}${REPO}/issues/1`, { method: 'PATCH' })).status, 404);
  assert.equal((await get(`${REPO}/issues/1`)).status, 200);
});
