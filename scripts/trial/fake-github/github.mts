// GitHub's REST API, enough for jobs, review rounds and the CI repair:
//
// GET  /repos/<o>/<r>/issues/<n>            the issue the job works on
// POST /repos/<o>/<r>/pulls                 the PR the job opens
// GET  /repos/<o>/<r>/pulls/<n>             the PR: state, head, base
// POST /repos/<o>/<r>/pulls/<n>/reviews     a review (send-review.sh), as a reviewer
// GET  /repos/<o>/<r>/pulls/<n>/reviews     its reviews
// GET  /repos/<o>/<r>/pulls/<n>/comments    their line comments
// POST /repos/<o>/<r>/issues/<n>/comments   a comment of the agent (issue or PR)
// GET  /repos/<o>/<r>/issues/<n>/comments   comments on an issue or PR
// GET  /repos/<o>/<r>/collaborators/<u>/permission   admin for the reviewer only
// GET  /repos/<o>/<r>/actions/runs/77[/jobs], /actions/jobs/1/logs   a failed CI run
import { asFields, BadRequest, branch, id, json, line, notFound, plain, text, type Context, type Reply } from './http.mts';
import { AGENT, CI_LOG, CI_RUN, FIRST_PR, ISSUES, now, of, REVIEWER, type Store } from './store.mts';

/** `rest` is the path after /repos/<owner>/<repo>. */
export function github(store: Store, context: Context, repo: string, rest: string[]): Reply {
  return context.method === 'POST' ? post(store, context, repo, rest) : get(store, context, repo, rest);
}

function get(store: Store, { root }: Context, repo: string, rest: string[]): Reply {
  const [kind, name, ...tail] = rest;
  const what = tail.join('/');
  if (kind === 'collaborators' && what === 'permission')
    // The reviewer may write; anyone else is not a collaborator.
    return name === REVIEWER.login ? json(200, { permission: 'admin' }) : notFound();
  if (kind === 'actions') return actions(store, `${root}/${repo}`, rest.slice(1).join('/'));

  const number = id(name);
  if (kind === 'issues' && what === '') {
    const issue = ISSUES.get(number);
    return issue ? json(200, { ...issue, number, html_url: `${root}/${repo}/issues/${number}` }) : notFound();
  }
  if (kind === 'issues' && what === 'comments') return json(200, of(store.comments, number));

  const pull = store.pull(number);
  if (kind !== 'pulls' || !pull) return notFound();
  if (what === 'reviews') return json(200, of(store.reviews, number));
  if (what === 'comments') return json(200, of(store.lineComments, number));
  if (what !== '') return notFound();
  return json(200, {
    number,
    html_url: `${root}/${repo}/pull/${number}`,
    state: 'open',
    head: { ref: pull.head, sha: store.sha(pull.head), repo: { full_name: repo } },
    base: { ref: pull.base },
  });
}

/** Run 77 of the CI workflow `test`, failed on `main` (send-ci-failure.sh). */
function actions(store: Store, repoUrl: string, what: string): Reply {
  const runUrl = `${repoUrl}/actions/runs/${CI_RUN}`;
  switch (what) {
    case `runs/${CI_RUN}`:
      return json(200, {
        id: CI_RUN,
        name: 'test',
        html_url: runUrl,
        head_branch: 'main',
        head_sha: store.sha('main'),
        conclusion: 'failure',
      });
    case `runs/${CI_RUN}/jobs`: {
      const steps = [
        { name: 'checkout', conclusion: 'success' },
        { name: 'go test ./...', conclusion: 'failure' },
      ];
      return json(200, {
        jobs: [{ id: 1, name: 'go test', html_url: `${runUrl}/job/1`, conclusion: 'failure', steps }],
      });
    }
    case 'jobs/1/logs':
      return plain(CI_LOG);
    default:
      return notFound();
  }
}

function post(store: Store, { root, body }: Context, repo: string, rest: string[]): Reply {
  const [kind, name, what] = rest;
  if (kind === 'pulls' && rest.length === 1) {
    store.pulls.push({
      title: text(body, 'title'),
      head: branch(body, 'head'),
      base: branch(body, 'base'),
      body: text(body, 'body', ''),
      draft: body.draft === true,
    });
    const number = FIRST_PR + store.pulls.length - 1;
    return json(201, { number, html_url: `${root}/${repo}/pull/${number}` });
  }
  const number = id(name);
  if (rest.length !== 3 || Number.isNaN(number)) return notFound();
  if (kind === 'pulls' && what === 'reviews') return store.pull(number) ? review(store, number, body) : notFound();
  if (kind === 'issues' && what === 'comments') {
    const comment = { user: AGENT, author_association: 'NONE', body: text(body, 'body', ''), created_at: now() };
    store.comments.push({ number, value: comment });
    const made = store.comments.length;
    return json(201, { id: made, html_url: `${root}/${repo}/issues/${number}#c${made}` });
  }
  return notFound();
}

function review(store: Store, number: number, body: Context['body']): Reply {
  const comments = body.comments ?? [];
  if (!Array.isArray(comments)) throw new BadRequest('comments is not a list');
  const by = { user: REVIEWER, author_association: 'OWNER' };
  // Read them all before anything is stored, so a bad one leaves no half review.
  const lines = comments.map((value: unknown) => {
    const comment = asFields(value, 'a comment');
    return { ...by, body: text(comment, 'body', ''), path: text(comment, 'path'), line: line(comment), created_at: now() };
  });
  const state = body.event === 'REQUEST_CHANGES' ? 'CHANGES_REQUESTED' : 'COMMENTED';
  store.reviews.push({ number, value: { ...by, body: text(body, 'body', ''), state, submitted_at: now() } });
  store.lineComments.push(...lines.map((value) => ({ number, value })));
  return json(200, { id: store.reviews.length });
}
