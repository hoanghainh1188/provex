// The local trial's stand-in for GitHub (github.mts) and GitLab (gitlab.mts), with pages to look at
// (pages.mts). For 127.0.0.1 only: it checks no token.
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { github } from './github.mts';
import { gitlab } from './gitlab.mts';
import { BadRequest, id, json, notFound, parseFields, type Context, type Reply } from './http.mts';
import { issuePage, mergeRequestPage, pullPage } from './pages.mts';
import { Store } from './store.mts';

export interface Options {
  /** The bare repository jobs push to. */
  remote: string;
  log: (line: string) => void;
}

export function createFakeGitHub({ remote, log }: Options): Server {
  const store = new Store(remote, log);
  const server = createServer((request, response) => {
    const { port } = server.address() as AddressInfo;
    answer(store, `http://127.0.0.1:${port}`, request, log)
      .catch((error: unknown) => {
        if (error instanceof BadRequest) return json(400, { message: error.message });
        log(`error: ${error instanceof Error ? error.stack : String(error)}`);
        return json(500, { message: 'Internal error of the fake GitHub: see its log' });
      })
      .then(({ status, type, body }) => {
        response.writeHead(status, { 'Content-Type': type, 'Content-Length': Buffer.byteLength(body) });
        response.end(body);
      });
  });
  return server;
}

async function answer(store: Store, root: string, request: IncomingMessage, log: Options['log']): Promise<Reply> {
  const { method = 'GET', url = '/' } = request;
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  const raw = Buffer.concat(chunks).toString('utf8');
  log(`${method} ${url} ${raw.slice(0, 300)}`.trimEnd());
  if (method !== 'GET' && method !== 'POST') return notFound();

  const parts = pathParts(url);
  const trialUser = request.headers['x-trial-user'];
  const context: Context = {
    root,
    method,
    body: method === 'POST' ? parseFields(raw) : {},
    trialUser: typeof trialUser === 'string' ? trialUser : undefined,
  };
  return route(store, context, parts);
}

/** Split before decoding: GitLab's project is one part, `demo-org%2Fdemo`. */
function pathParts(url: string): string[] {
  const path = (url.split('?')[0] ?? '').replace(/^\/+|\/+$/g, '');
  try {
    return path.split('/').map(decodeURIComponent);
  } catch {
    throw new BadRequest('the path is not valid');
  }
}

function route(store: Store, context: Context, parts: string[]): Reply {
  const [first, second, third, project, ...rest] = parts;
  if (first === 'api' && second === 'v4')
    return third === 'projects' && project ? gitlab(store, context, project, rest) : notFound();
  if (first === 'repos') return github(store, context, `${second}/${third}`, parts.slice(3));
  if (context.method !== 'GET') return notFound();
  const number = id(parts.at(-1));
  if (parts.length >= 4 && parts.at(-2) === 'merge_requests') return mergeRequestPage(store, number);
  if (parts.length === 4 && third === 'pull') return pullPage(store, number);
  if (parts.length === 4 && third === 'issues') return issuePage(store, number);
  return notFound();
}
