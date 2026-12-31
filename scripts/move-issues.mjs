// Creates the issues of a private repository again in a new, empty one, with the same numbers (#20).
// GitHub cannot transfer issues from a private to a public repository, and it numbers issues and pull
// requests in one row. So a closed placeholder takes the number of each pull request.
//
// node scripts/move-issues.mjs <from> <to>            shows what it would do; writes nothing
// node scripts/move-issues.mjs <from> <to> --apply    does it; safe to run again after a failure
//
// Run it before the first push to the new repository: Dependabot opens pull requests after it, and
// they would take numbers. The new repository must be private, so nobody is notified.
import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const REPO = /^[A-Za-z0-9-]+\/[A-Za-z0-9_.-]+$/;
const PLACEHOLDER = 'moved-pr';
/** GitHub allows about 80 new items per minute. */
const PAUSE_MS = 1_000;

const day = (time) => time.slice(0, 10);

/** What the new repository gets for one item of the old one. */
export function target(item, comments) {
  if (item.pull_request) {
    const end = item.pull_request.merged_at ? `merged on ${day(item.pull_request.merged_at)}` : 'closed without a merge';
    return {
      title: `Pull request ${item.number} (before this repository was public)`,
      body: `Keeps the number. The pull request was ${end}; its text and review stay in the private archive.`,
      labels: [PLACEHOLDER],
      milestone: null,
      state: 'closed',
      state_reason: 'not_planned',
      comments: [],
    };
  }
  return {
    title: item.title,
    body: `${item.body ?? ''}\n\n---\n_Opened on ${day(item.created_at)}; moved from the private repository._`,
    labels: item.labels.map((label) => label.name),
    milestone: item.milestone?.title ?? null,
    state: item.state,
    state_reason: item.state === 'closed' ? (item.state_reason ?? 'completed') : null,
    comments: comments.map((comment) => `_Written on ${day(comment.created_at)}._\n\n${comment.body}`),
  };
}

/** Everything that must be true before the first write. Returns the problems. */
export function problems(items, existing, toPrivate) {
  const found = [];
  if (!toPrivate) found.push('the new repository is not private');
  items.forEach((item, index) => {
    if (item.number !== index + 1) found.push(`number ${index + 1} is missing in the old repository`);
    if (item.pull_request && item.state === 'open') found.push(`pull request ${item.number} is still open`);
  });
  existing.forEach((item, index) => {
    const source = items[index];
    if (item.number !== index + 1 || !source || item.pull_request || item.title !== target(source, []).title) {
      found.push(`number ${item.number} of the new repository is something else`);
    }
  });
  return [...new Set(found)];
}

/** `gh api`, so the script never sees a token. */
function github(method, path, body) {
  const args = ['api', '--method', method, path, ...(body ? ['--input', '-'] : ['--paginate', '--slurp'])];
  const input = body ? JSON.stringify(body) : undefined;
  const text = execFileSync('gh', args, { input, encoding: 'utf8', maxBuffer: 1 << 28, stdio: 'pipe' });
  const answer = JSON.parse(text);
  return body ? answer : answer.flat();
}

export async function move({ from, to, apply, api = github, pause = () => sleep(PAUSE_MS), log = console.log }) {
  const read = (path) => api('GET', path);
  const write = async (method, path, body) => {
    const answer = api(method, path, body);
    await pause();
    return answer;
  };
  const list = (repo) => read(`repos/${repo}/issues?state=all&per_page=100`).sort((a, b) => a.number - b.number);
  // The list can lag behind a write whose answer was lost, so each number is asked for on its own.
  const find = (number) => {
    try {
      return read(`repos/${to}/issues/${number}`)[0];
    } catch (error) {
      if (/HTTP 404/.test(`${error.stderr ?? ''}${error.message}`)) return undefined;
      throw error;
    }
  };
  const commentsOf = (repo, number) => read(`repos/${repo}/issues/${number}/comments?per_page=100`);

  const items = list(from);
  const existing = list(to);
  const found = problems(items, existing, read(`repos/${to}`)[0].private === true);
  if (found.length > 0) throw new Error(found.join('\n'));
  log(`${items.length} numbers, ${items.filter((item) => item.pull_request).length} of them pull requests; ${existing.length} exist already`);
  if (!apply) return;

  const oldLabels = read(`repos/${from}/labels?per_page=100`);
  const newLabels = new Set(read(`repos/${to}/labels?per_page=100`).map((label) => label.name));
  const labels = [...oldLabels, { name: PLACEHOLDER, color: 'ededed', description: 'Keeps the number of an earlier pull request' }];
  for (const { name, color, description } of labels) {
    if (!newLabels.has(name)) await write('POST', `repos/${to}/labels`, { name, color, description: description ?? '' });
  }
  const milestones = new Map(read(`repos/${to}/milestones?state=all&per_page=100`).map((entry) => [entry.title, entry.number]));
  const oldMilestones = read(`repos/${from}/milestones?state=all&per_page=100`).sort((a, b) => a.number - b.number);
  for (const { title, description, state, due_on } of oldMilestones) {
    if (milestones.has(title)) continue;
    const body = { title, state, description: description ?? '', ...(due_on ? { due_on } : {}) };
    milestones.set(title, (await write('POST', `repos/${to}/milestones`, body)).number);
  }

  for (const item of items) {
    const wanted = target(item, item.pull_request || item.comments === 0 ? [] : commentsOf(from, item.number));
    let current = find(item.number);
    if (current && (current.pull_request || current.title !== wanted.title)) {
      throw new Error(`number ${item.number} of the new repository is something else`);
    }
    const isNew = !current;
    if (isNew) {
      const { title, body, labels: names, milestone } = wanted;
      current = await write('POST', `repos/${to}/issues`, { title, body, labels: names, ...(milestone ? { milestone: milestones.get(milestone) } : {}) });
      if (current.number !== item.number) throw new Error(`${item.number} became ${current.number}: something else took a number; start again with a new repository`);
    }
    const written = isNew || wanted.comments.length === 0 ? 0 : commentsOf(to, item.number).length;
    for (const body of wanted.comments.slice(written)) await write('POST', `repos/${to}/issues/${item.number}/comments`, { body });
    if (current.state !== wanted.state) {
      const reason = wanted.state === 'closed' ? wanted.state_reason : 'reopened';
      await write('PATCH', `repos/${to}/issues/${item.number}`, { state: wanted.state, state_reason: reason });
    }
    log(`${item.number} ${wanted.state}`);
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [from, to, flag, ...rest] = process.argv.slice(2);
  if (!REPO.test(from ?? '') || !REPO.test(to ?? '') || from === to || ![undefined, '--apply'].includes(flag) || rest.length > 0) {
    console.error('usage: node scripts/move-issues.mjs <owner/from> <owner/to> [--apply]');
    process.exit(2);
  }
  try {
    await move({ from, to, apply: flag === '--apply' });
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
