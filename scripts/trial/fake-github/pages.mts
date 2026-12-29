// The issue, the PR and the merge request as pages, to look at in a browser:
// /<o>/<r>/issues/<n>, /<o>/<r>/pull/<n> and /<path>/-/merge_requests/<iid>.
import { notFound, page, type Reply } from './http.mts';
import { ISSUES, of, type Store } from './store.mts';

const ESCAPES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#x27;',
};
const escape = (value: string): string => value.replace(/[&<>"']/g, (char) => ESCAPES[char] ?? char);
const pre = (value: string): string => `<pre>${escape(value)}</pre>`;
const list = (values: string[]): string => values.map(pre).join('') || '<p>none</p>';

const STYLE =
  'body{font:15px system-ui;max-width:960px;margin:2em auto;padding:0 16px}' +
  'pre{background:#f6f8fa;padding:12px;overflow:auto;white-space:pre-wrap}' +
  '.add{color:#116329}.del{color:#82071e}';

const layout = (title: string, inner: string): Reply =>
  page(`<!doctype html><meta charset=utf-8><title>${escape(title)}</title><style>${STYLE}</style>${inner}`);

function diffLines(diff: string): string {
  const lines = diff.split('\n').map((line) => {
    const kind = line.startsWith('+') ? 'add' : line.startsWith('-') ? 'del' : '';
    return `<span class="${kind}">${escape(line)}</span>`;
  });
  return `<pre>${lines.join('\n')}</pre>`;
}

export function pullPage(store: Store, number: number): Reply {
  const pull = store.pull(number);
  if (!pull) return notFound();
  const review = [
    ...of(store.reviews, number).map((r) => `${r.state}: ${r.body}`),
    ...of(store.lineComments, number).map((c) => `${c.path}:${c.line}: ${c.body}`),
  ];
  return layout(
    pull.title,
    `<h1>${escape(pull.title)} #${number}</h1>` +
      `<p><code>${escape(pull.head)}</code> → <code>${escape(pull.base)}</code>${pull.draft ? ' (draft)' : ''}</p>` +
      `<h2>Description</h2>${pre(pull.body)}` +
      `<h2>Commits</h2>${pre(store.commits(pull.base, pull.head))}` +
      `<h2>Review</h2>${list(review)}` +
      `<h2>Replies</h2>${list(of(store.comments, number).map((c) => c.body))}` +
      `<h2>Diff</h2>${diffLines(store.diff(pull.base, pull.head))}`,
  );
}

export function mergeRequestPage(store: Store, iid: number): Reply {
  const found = store.mergeRequest(iid);
  if (!found) return notFound();
  const { title, source_branch: source, target_branch: target } = found;
  const discussion = of(store.mergeRequestNotes, iid).map(({ author, position, body }) => {
    const where = position ? ` ${position.new_path}:${position.new_line}` : '';
    return `${author.username}${where}: ${body}`;
  });
  return layout(
    title,
    `<h1>${escape(title)} !${iid}</h1>` +
      `<p><code>${escape(source)}</code> → <code>${escape(target)}</code></p>` +
      `<h2>Description</h2>${pre(found.description)}` +
      `<h2>Commits</h2>${pre(store.commits(target, source))}` +
      `<h2>Discussion</h2>${list(discussion)}` +
      `<h2>Diff</h2>${diffLines(store.diff(target, source))}` +
      `<h2>Notes on the issue</h2>${list(store.issueNotes)}`,
  );
}

export function issuePage(store: Store, number: number): Reply {
  const issue = ISSUES.get(number);
  if (!issue) return notFound();
  return layout(
    issue.title,
    `<h1>${escape(issue.title)} #${number}</h1>${pre(issue.body)}` +
      `<h2>Comments</h2>${list(of(store.comments, number).map((c) => c.body))}`,
  );
}
