// What the fake GitHub and GitLab know: one issue, one failed CI run, and what jobs and the send-*.sh
// scripts add. In memory only: a restart forgets it.
import { spawnSync } from 'node:child_process';

export const FIRST_PR = 100; // so a PR never shares a number with an issue
export const CI_RUN = 77;
export const REVIEWER = { login: 'reviewer', type: 'User' };
export const AGENT = { login: 'aegis-bot', type: 'Bot' };
export const GITLAB_REVIEWER = { id: 42, username: 'reviewer', bot: false };
export const GITLAB_AGENT = { id: 99, username: 'aegis-bot', bot: false };

export interface Issue {
  title: string;
  body: string;
}
export interface Pull {
  title: string;
  head: string;
  base: string;
  body: string;
  draft: boolean;
}
export interface MergeRequest {
  title: string;
  source_branch: string;
  target_branch: string;
  description: string;
}
export interface Comment {
  user: typeof AGENT;
  author_association: string;
  body: string;
  created_at: string;
}
export interface Review {
  user: typeof REVIEWER;
  author_association: string;
  body: string;
  state: string;
  submitted_at: string;
}
export interface LineComment extends Comment {
  path: string;
  line: number;
}
export interface Note {
  author: typeof GITLAB_REVIEWER;
  body: string;
  system: boolean;
  created_at: string;
  position?: { new_path: string; new_line: number };
}
/** A record of the issue, PR or merge request `number`. */
export interface On<T> {
  number: number;
  value: T;
}

export const ISSUES: ReadonlyMap<number, Issue> = new Map([
  [
    1,
    {
      title: 'Truncate cuts multi-byte characters in half',
      body:
        '`textutil.Truncate("Xin chào thế giới", 9)` returns invalid UTF-8: ' +
        'it slices bytes, not characters, so a Vietnamese or emoji ' +
        'character at the cut is split and shows as `�`.\n\n' +
        'Expected: at most `max` characters (runes), the last one `…` ' +
        'when the text was cut, and always valid UTF-8.',
    },
  ],
]);

export const CI_LOG = [
  '2026-10-28T09:00:01Z go test ./...',
  '2026-10-28T09:00:03Z --- FAIL: TestTruncateKeepsWholeRunes (0.00s)',
  '2026-10-28T09:00:03Z     textutil_test.go:21: Truncate("Xin chào thế giới", 9) = ' +
    '"Xin ch\\xc3…", want valid UTF-8 with at most 9 runes',
  '2026-10-28T09:00:03Z FAIL',
  '2026-10-28T09:00:03Z FAIL\texample.com/demo/textutil\t0.004s',
  '2026-10-28T09:00:03Z ##[error]Process completed with exit code 1.',
  '',
].join('\n');

export class Store {
  readonly pulls: Pull[] = [];
  readonly comments: On<Comment>[] = [];
  readonly reviews: On<Review>[] = [];
  readonly lineComments: On<LineComment>[] = [];
  readonly mergeRequests: MergeRequest[] = [];
  readonly issueNotes: string[] = [];
  readonly mergeRequestNotes: On<Note>[] = [];
  readonly #remote: string;
  readonly #log: (line: string) => void;

  /** `remote` is the bare repository jobs push to. */
  constructor(remote: string, log: (line: string) => void) {
    this.#remote = remote;
    this.#log = log;
  }

  pull(number: number): Pull | undefined {
    return this.pulls[number - FIRST_PR];
  }

  mergeRequest(iid: number): MergeRequest | undefined {
    return this.mergeRequests[iid - 1];
  }

  /** The commit of a branch, or '' when the branch is not there. */
  sha(branch: string): string {
    return this.#git('rev-parse', '--verify', `refs/heads/${branch}`);
  }

  diff(base: string, head: string): string {
    return this.#git('diff', `${base}...${head}`, '--');
  }

  commits(base: string, head: string): string {
    return this.#git('log', '--format=%h %an: %s', `${base}..${head}`, '--');
  }

  #git(...args: string[]): string {
    const result = spawnSync('git', ['-C', this.#remote, ...args], {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
    if (result.error) throw result.error;
    if (result.status !== 0) this.#log(`git ${args[0]}: ${result.stderr.trim()}`);
    return result.stdout.trim();
  }
}

export const of = <T,>(records: readonly On<T>[], number: number): T[] =>
  records.filter((record) => record.number === number).map((record) => record.value);

/** The time as both APIs write it, to the second. */
export const now = (): string => new Date().toISOString().replace(/\.\d+Z$/, 'Z');
