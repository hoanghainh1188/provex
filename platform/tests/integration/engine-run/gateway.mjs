// The model gateway of `pnpm test:engine-run` (#120): answers `/v1/messages` with the turns the test
// registered for a virtual key, and remembers the calls. No provider and no real key. Any model but
// the one the turns are for gets a fixed text, as the engine's Light tier only summarises.
//   POST   /test/keys  {key, model, turns}   registers a run
//   DELETE /test/keys  {key}                 revokes its key
//   POST   /test/calls {key}                 the bodies of its calls, in order
//   GET    /key/info                         as LiteLLM: 401 once the key is revoked
// A turn is {content, usage?} or {hang: true}, which is never answered.
import http from 'node:http';

const ADMIN_KEY = process.env.STUB_ADMIN_KEY ?? '';
if (ADMIN_KEY.length < 16) throw new Error('STUB_ADMIN_KEY is missing or too short');

const runs = new Map();

const read = async (req) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
};

const server = http.createServer(async (req, res) => {
  const answer = (status, body) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  const body = await read(req);
  if (req.url.startsWith('/test/')) {
    if (req.headers['x-admin-key'] !== ADMIN_KEY) return answer(403, {});
    const run = runs.get(body.key);
    if (req.url === '/test/calls') return answer(200, run?.calls ?? []);
    if (req.method === 'POST') runs.set(body.key, { ...body, calls: [], revoked: false });
    else if (run) run.revoked = true;
    return answer(200, {});
  }
  const bearer = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1];
  const run = runs.get(bearer ?? req.headers['x-api-key']);
  if (!run || run.revoked) return answer(401, { error: { type: 'auth_error' } });
  if (req.url === '/key/info') return answer(200, { info: { spend: 0, max_budget: 2 } });
  if (req.method !== 'POST' || req.url !== '/v1/messages') return answer(404, {});
  run.calls.push(body);
  const light = { content: [{ type: 'text', text: 'The gate failed; see the named files.' }] };
  const done = { content: [{ type: 'text', text: 'no more turns' }] };
  const turn = body.model === run.model ? (run.turns.shift() ?? done) : light;
  if (turn.hang) return undefined;
  return answer(200, {
    id: 'msg_1',
    type: 'message',
    role: 'assistant',
    model: body.model,
    content: turn.content,
    stop_reason: turn.content.some((c) => c.type === 'tool_use') ? 'tool_use' : 'end_turn',
    usage: turn.usage ?? { input_tokens: 1000, output_tokens: 100 },
  });
});
server.listen(4000, '0.0.0.0');
