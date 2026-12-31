// Engine API v1: what the shared fixtures cannot show, mostly about size.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as contracts from '@provex/contracts';

const { ENGINE_API_MAX_BYTES, ParseError, parsePollRequest, parsePollResponse, parseStartRequest, parseStepResult } = contracts;
const load = (path) => JSON.parse(readFileSync(new URL(`../${path}.json`, import.meta.url), 'utf8'));
const schemas = Object.fromEntries(['common', 'run-event.v1', 'engine-api.v1']
  .map((name) => [`${name}.schema.json`, load(`schema/${name}.schema`)]));
const api = schemas['engine-api.v1.schema.json'];
const bodies = Object.entries(api.$defs).filter(([, schema]) => schema['x-max-bytes']);

const refusal = (parse, input) => {
  try {
    parse(input);
  } catch (error) {
    assert.ok(error instanceof ParseError, `${error}`);
    return error;
  }
  return assert.fail('the document was accepted');
};

// JSON.stringify writes a character with at most 6 bytes, e.g. \u001b.
const BYTES_PER_CHARACTER = 6;
// The longest text a pattern without '*', '+' or '{n,}' can match here is a repository name (201).
const LONGEST_BOUNDED_PATTERN = 256;
const sum = (xs) => xs.reduce((a, b) => a + b, 0);

function stringBytes({ maxLength, pattern }, at) {
  if (maxLength === undefined) {
    const quantifiers = (pattern ?? '*').replace(/\\./g, '').replace(/\[[^\]]*\]/g, '');
    assert.doesNotMatch(quantifiers, /[*+]|\{\d+,\}/, `${at}: a string without a maximum size`);
  }
  return 2 + BYTES_PER_CHARACTER * (maxLength ?? LONGEST_BOUNDED_PATTERN);
}

/** An upper bound of the JSON that a schema allows. It fails on a text or list without a maximum. */
function maxBytes(schema, file, at) {
  if (schema.$ref) {
    const [name, pointer] = schema.$ref.split('#');
    const target = name || file;
    const root = schemas[target];
    return maxBytes(pointer ? root.$defs[pointer.replace('/$defs/', '')] : root, target, `${at} > ${schema.$ref}`);
  }
  if ('const' in schema) return JSON.stringify(schema.const).length;
  if (schema.enum) return Math.max(...schema.enum.map((v) => JSON.stringify(v).length));
  const variants = schema.oneOf ? Math.max(...schema.oneOf.map((s, i) => maxBytes(s, file, `${at}/oneOf/${i}`))) : 0;
  if (schema.properties) {
    // The payload of an event is a bare object at the top and closed in each variant.
    const own = Object.entries(schema.properties).filter(([key]) => !(schema.discriminator && ['payload', 'type'].includes(key)));
    return variants + 2 + sum(own.map(([key, s]) => key.length + 4 + maxBytes(s, file, `${at}/${key}`)));
  }
  if (schema.oneOf) return variants;
  switch (schema.type) {
    case 'string': return stringBytes(schema, at);
    case 'array':
      assert.ok(Number.isInteger(schema.maxItems), `${at}: a list without a maximum size`);
      return 2 + schema.maxItems * (1 + maxBytes(schema.items, file, `${at}[]`));
    case 'integer': return 20;
    case 'boolean': return 5;
    case 'null': return 4;
    default: return assert.fail(`${at}: teach this test about ${JSON.stringify(schema)}`);
  }
}

test('every text and list has a maximum, and every body fits the largest document of its schema', () => {
  assert.equal(bodies.length, 6);
  for (const [name, schema] of bodies) {
    const largest = maxBytes(schema, 'engine-api.v1.schema.json', name);
    assert.ok(largest <= schema['x-max-bytes'], `${name}: up to ${largest} bytes, but the body may have ${schema['x-max-bytes']}`);
  }
});

test('the limits are exported, so that a server can stop reading in time', () => {
  assert.deepEqual(ENGINE_API_MAX_BYTES, Object.fromEntries(bodies.map(([name, schema]) => [name, schema['x-max-bytes']])));
  assert.ok(Object.isFrozen(ENGINE_API_MAX_BYTES));
});

test('the size is checked in bytes and before the JSON is read', () => {
  const max = ENGINE_API_MAX_BYTES.poll_request;
  const document = '{"api_version":1,"last_seq":0}';
  assert.deepEqual(parsePollRequest(document.padEnd(max)), { api_version: 1, last_seq: 0 });
  const error = refusal(parsePollRequest, document.padEnd(max + 1));
  assert.deepEqual(error.detail, { kind: 'size', max_bytes: max });
  assert.equal(error.message, `larger than ${max} bytes`);
  assert.equal(refusal(parsePollRequest, new Uint8Array(max + 1)).detail.kind, 'size');
  // Fewer characters than the limit, but more bytes.
  assert.equal(refusal(parsePollRequest, 'é'.repeat(max / 2 + 1)).detail.kind, 'size');
  assert.equal(refusal(parsePollRequest, 'é'.repeat(max / 2)).detail.kind, 'json');
});

test('the longest output passes in its worst spelling, and one character more does not', () => {
  const { maxLength } = api.$defs.step_result.properties.output;
  const result = (output) => JSON.stringify({ ...load('fixtures/valid/step_result'), output });
  assert.equal(parseStepResult(result('\u0001'.repeat(maxLength))).output.length, maxLength);
  assert.deepEqual(refusal(parseStepResult, result('x'.repeat(maxLength + 1))).detail, { kind: 'schema', path: '/output', keyword: 'maxLength' });
});

test('the envelope stays the exact text, and is not judged here', () => {
  const start = load('fixtures/valid/start_request');
  assert.equal(parseStartRequest(JSON.stringify(start)).envelope, start.envelope);
  assert.equal(parseStartRequest(JSON.stringify({ ...start, envelope: 'not an envelope' })).envelope, 'not an envelope');
});

test('a step request has the fields of ADR-C05 D2 and no other', () => {
  const { properties, additionalProperties } = api.$defs.step_request;
  assert.equal(additionalProperties, false);
  assert.deepEqual(Object.keys(properties).sort(), ['argv', 'caches', 'env', 'folder', 'image', 'kind', 'step_id', 'timeout_s', 'tree']);
});

test('errors do not quote the key, the text or a command', () => {
  const start = load('fixtures/valid/start_request');
  const poll = load('fixtures/valid/poll_response');
  const step = (change) => ({ ...poll, step: { ...poll.step, ...change } });
  const errors = [
    [parseStartRequest, { ...start, virtual_key: 'SECRET key' }],
    [parseStartRequest, { ...start, envelope: '', task: { ...start.task, spec: { text: 'SECRET', truncated: 'SECRET' } } }],
    [parsePollResponse, step({ argv: ['SECRET\0'] })],
    [parsePollResponse, step({ env: [{ name: 'SECRET', value: '1' }, { name: 'SECRET', value: '2' }] })],
  ].map(([parse, document]) => refusal(parse, JSON.stringify(document)));
  for (const error of errors) {
    assert.doesNotMatch(`${error.stack} ${JSON.stringify(error)} ${error.cause}`, /SECRET/);
  }
});
