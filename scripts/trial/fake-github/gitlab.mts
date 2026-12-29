// GitLab's REST API under /api/v4/projects/<path>, enough for an issue's job, a review round and the
// CI repair:
//
// GET  .../issues/<iid>, POST .../issues/<iid>/notes
// POST .../merge_requests, GET .../merge_requests/<iid>[/notes]
// POST .../merge_requests/<iid>/notes       as the reviewer with `X-Trial-User: reviewer`
// GET  .../pipelines/77[/jobs], .../jobs/1/trace   a failed pipeline
// GET  .../members/all/42                   the reviewer
import { branch, id, json, line, notFound, plain, text, type Context, type Reply } from './http.mts';
import { CI_LOG, CI_RUN, GITLAB_AGENT, GITLAB_REVIEWER, ISSUES, now, of, type Note, type Store } from './store.mts';

const MAINTAINER = 40;

/** `rest` is the path after the project. */
export function gitlab(store: Store, context: Context, project: string, rest: string[]): Reply {
  const [kind, name, ...tail] = rest;
  if (kind === 'merge_requests' && name !== undefined) return mergeRequest(store, context, project, id(name), tail);
  return context.method === 'POST' ? post(store, context, project, rest) : get(store, context, project, rest);
}

function get(store: Store, { root }: Context, project: string, rest: string[]): Reply {
  const [kind, name, last] = rest;
  const url = `${root}/${project}/-`;
  if (kind === 'issues' && rest.length === 2) {
    const issue = ISSUES.get(id(name));
    if (!issue) return notFound();
    const iid = id(name);
    return json(200, { iid, title: issue.title, description: issue.body, web_url: `${url}/issues/${iid}` });
  }
  if (kind === 'members' && name === 'all' && rest.length === 3)
    // The reviewer is a Maintainer; anyone else is not a member.
    return id(last) === GITLAB_REVIEWER.id
      ? json(200, { id: GITLAB_REVIEWER.id, access_level: MAINTAINER })
      : notFound();
  switch (rest.join('/')) {
    // The same failed test as GitHub's run, as a pipeline.
    case `pipelines/${CI_RUN}`:
      return json(200, {
        id: CI_RUN,
        status: 'failed',
        ref: 'main',
        sha: store.sha('main'),
        web_url: `${url}/pipelines/${CI_RUN}`,
      });
    case `pipelines/${CI_RUN}/jobs`:
      return json(200, [{ id: 1, name: 'go-test', stage: 'test', web_url: `${url}/jobs/1` }]);
    case 'jobs/1/trace':
      return plain(CI_LOG);
    default:
      return notFound();
  }
}

function post(store: Store, { root, body }: Context, project: string, rest: string[]): Reply {
  const [kind, name, last] = rest;
  if (kind === 'merge_requests' && rest.length === 1) {
    store.mergeRequests.push({
      title: text(body, 'title'),
      source_branch: branch(body, 'source_branch'),
      target_branch: branch(body, 'target_branch'),
      description: text(body, 'description', ''),
    });
    const iid = store.mergeRequests.length;
    return json(201, { iid, web_url: `${root}/${project}/-/merge_requests/${iid}` });
  }
  if (kind === 'issues' && last === 'notes' && rest.length === 3 && !Number.isNaN(id(name))) {
    store.issueNotes.push(text(body, 'body', ''));
    return json(201, { id: store.issueNotes.length });
  }
  return notFound();
}

function mergeRequest(store: Store, context: Context, project: string, iid: number, tail: string[]): Reply {
  const found = store.mergeRequest(iid);
  const what = tail.join('/');
  if (!found) return notFound();
  if (what === 'notes') {
    if (context.method === 'GET') return json(200, of(store.mergeRequestNotes, iid));
    store.mergeRequestNotes.push({ number: iid, value: note(context) });
    return json(201, { id: store.mergeRequestNotes.length });
  }
  if (what !== '' || context.method !== 'GET') return notFound();
  return json(200, {
    iid,
    web_url: `${context.root}/${project}/-/merge_requests/${iid}`,
    state: 'opened',
    source_branch: found.source_branch,
    target_branch: found.target_branch,
    sha: store.sha(found.source_branch),
    source_project_id: 7,
    target_project_id: 7,
  });
}

function note({ body, trialUser }: Context): Note {
  const written: Note = {
    author: trialUser === GITLAB_REVIEWER.username ? GITLAB_REVIEWER : GITLAB_AGENT,
    body: text(body, 'body', ''),
    system: false,
    created_at: now(),
  };
  if (!body.path) return written;
  return { ...written, position: { new_path: text(body, 'path'), new_line: line(body) } };
}
