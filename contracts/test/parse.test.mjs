// The public entry point. The fixtures run through the same functions in scripts/check.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as contracts from '@provex/contracts';

const { ParseError, parseContract, parseEnvelope, parseEvent } = contracts;
const fixture = (name) => JSON.parse(readFileSync(new URL(`../fixtures/valid/${name}.json`, import.meta.url), 'utf8'));
const contract = () => fixture('contract-dev-knowledge');

/** Everything a log line or a serializer could take from the error. */
const everything = (error) => [
  error.message, error.stack, String(error), JSON.stringify(error), String(error.cause),
  ...Object.getOwnPropertyNames(error).map((name) => String(error[name])),
].join('\n');

const refusal = (parse, input) => {
  try {
    parse(input);
  } catch (error) {
    assert.ok(error instanceof ParseError, `${error}`);
    return error;
  }
  return assert.fail('the document was accepted');
};

test('the package exports the parse functions, their error and the size limits only', () => {
  assert.deepEqual(Object.keys(contracts).sort(), [
    'ENGINE_API_MAX_BYTES', 'ParseError', 'parseContract', 'parseEnvelope', 'parseEvent', 'parsePollRequest',
    'parsePollResponse', 'parseRunResult', 'parseStartRequest', 'parseStepResult', 'parseStopRequest',
  ]);
});

test('a valid document comes back unchanged, from text or bytes', () => {
  for (const [parse, name] of [[parseContract, 'contract-dev-knowledge'], [parseEnvelope, 'envelope'], [parseEvent, 'event-model-called']]) {
    const document = fixture(name);
    const text = JSON.stringify(document);
    assert.deepEqual(parse(text), document);
    assert.deepEqual(parse(new TextEncoder().encode(text)), document);
  }
});

// What the caller holds must stay what was checked.
test('the result cannot be changed, at any depth', () => {
  const parsed = parseContract(JSON.stringify(contract()));
  assert.throws(() => { parsed.max_iterations = 1; }, TypeError);
  assert.throws(() => parsed.allowed_tools.push('tool:zebra'), TypeError);
  assert.throws(() => { parsed.agent.fingerprint_components.skills[0].sha256 = ''; }, TypeError);
  const envelope = parseEnvelope(JSON.stringify(fixture('envelope')));
  assert.throws(() => { envelope.contract.governance.environment = 'prod'; }, TypeError);
  const event = parseEvent(JSON.stringify(fixture('event-model-called')));
  assert.throws(() => { event.payload.input_tokens = 0; }, TypeError);
});

test('refused bytes do not affect the next document', () => {
  const bytes = new TextEncoder().encode(JSON.stringify(contract()));
  for (const broken of [Uint8Array.from([0x22, 0xff]), Uint8Array.from([0x22, 0xe2, 0x82])]) {
    assert.equal(refusal(parseContract, broken).detail.kind, 'json');
    assert.deepEqual(parseContract(bytes), contract());
  }
});

test('each function takes its own kind of document only', () => {
  assert.equal(refusal(parseContract, JSON.stringify(fixture('envelope'))).detail.kind, 'schema');
  assert.equal(refusal(parseEnvelope, JSON.stringify(contract())).detail.kind, 'schema');
  assert.equal(refusal(parseEvent, JSON.stringify(contract())).detail.kind, 'schema');
});

test('text that is not JSON', () => {
  const text = JSON.stringify(contract());
  const bytes = new TextEncoder().encode(text);
  const invalidUtf8 = Uint8Array.from([0x22, 0xff, 0x22]);
  const withBom = Uint8Array.from([0xef, 0xbb, 0xbf, ...bytes]);
  for (const input of ['', '{', text.slice(0, -1), `${text}x`, invalidUtf8, withBom]) {
    const error = refusal(parseContract, input);
    assert.deepEqual(error.detail, { kind: 'json' });
    assert.equal(error.message, 'not JSON');
  }
});

test('a value that is already parsed is a mistake of the caller, not a refused document', () => {
  for (const input of [contract(), null, undefined, 6]) {
    assert.throws(() => parseContract(input), TypeError);
  }
});

test('a schema error names the path and the keyword', () => {
  const cases = [
    ['/repo', 'pattern', (c) => { c.repo = 'no slash'; }],
    ['/schema_version', 'const', (c) => { c.schema_version = 5; }],
    ['/tool_grants/0/max_calls', 'minimum', (c) => { c.tool_grants[0].max_calls = 0; }],
    ['/governance/action_modes/3/block_window_min', 'type', (c) => { c.governance.action_modes[3].block_window_min = null; }],
    ['/governance/action_modes/3/block_window_min', 'oneOf', (c) => { c.governance.action_modes[3].block_window_min = 9999; }],
    ['/knowledge', 'oneOf', (c) => { c.knowledge.max_results = 99; }],
    ['', 'required', (c) => { delete c.run_id; }],
    ['', 'additionalProperties', (c) => { c.autonomy_level = 'L2'; }],
  ];
  for (const [path, keyword, change] of cases) {
    const document = contract();
    change(document);
    const error = refusal(parseContract, JSON.stringify(document));
    assert.deepEqual(error.detail, { kind: 'schema', path, keyword });
    assert.equal(error.message, `schema: ${keyword} at '${path}'`);
  }
});

test('an invariant error names the code, also for the contract in an envelope', () => {
  const document = contract();
  document.expires_at = document.issued_at;
  const envelope = { ...fixture('envelope'), contract: document };
  for (const error of [
    refusal(parseContract, JSON.stringify(document)),
    refusal(parseEnvelope, JSON.stringify(envelope)),
  ]) {
    assert.deepEqual(error.detail, { kind: 'invariant', code: 'I12' });
    assert.equal(error.message, 'invariant I12 is broken');
  }
});

// Errors reach logs and Run Events, which must not carry contract content.
test('errors do not quote the document', () => {
  const broken = [
    '{"SECRET',
    'SECRET',
    { ...contract(), repo: 'SECRET value' },
    { ...contract(), SECRET: 1 },
    { ...contract(), memory: { ...contract().memory, SECRET: 1 } },
    { ...contract(), memory: { ...contract().memory, reason: 'SECRET' } },
    { ...contract(), allowed_models: ['SECRET', 'jp.anthropic.claude-sonnet-5-5'] },
  ].map((input) => refusal(parseContract, typeof input === 'string' ? input : JSON.stringify(input)));
  const event = fixture('event-model-called');
  broken.push(
    refusal(parseEvent, JSON.stringify({ ...event, type: 'SECRET' })),
    refusal(parseEvent, JSON.stringify({ ...event, SECRET: 1 })),
    refusal(parseEvent, JSON.stringify({ ...event, payload: { ...event.payload, SECRET: 1 } })),
  );
  assert.deepEqual([...new Set(broken.map((error) => error.detail.kind))], ['json', 'schema', 'invariant']);
  for (const error of broken) assert.ok(!everything(error).includes('SECRET'), everything(error));
});

test('keys that collide with Object.prototype are refused like any unknown key', () => {
  for (const key of ['__proto__', 'constructor', 'toString']) {
    const text = JSON.stringify(contract()).replace('{', `{"${key}":{},`);
    assert.equal(refusal(parseContract, text).detail.keyword, 'additionalProperties', key);
  }
});
