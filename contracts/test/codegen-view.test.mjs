import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildCodegenView } from '../scripts/codegen-view.mjs';

const load = (name) => JSON.parse(readFileSync(new URL(`../schema/${name}.schema.json`, import.meta.url), 'utf8'));
const sources = () => ({
  common: load('common'),
  contract: load('run-contract.v6'),
  event: load('run-event.v1'),
  api: load('engine-api.v1'),
});

/** Every object in a JSON value, depth first. */
function* objects(node) {
  if (node === null || typeof node !== 'object') return;
  if (!Array.isArray(node)) yield node;
  for (const child of Object.values(node)) yield* objects(child);
}

test('every $ref points at a definition inside the view', () => {
  const view = buildCodegenView(sources());
  const refs = [...objects(view)].map((o) => o.$ref).filter(Boolean);
  assert.ok(refs.length > 0);
  for (const ref of refs) assert.ok(view.definitions[ref.replace('#/definitions/', '')], ref);
});

test('no conditional is left for a generator to ignore', () => {
  for (const o of objects(buildCodegenView(sources()))) {
    for (const key of ['if', 'then', 'else', 'x-max-bytes']) assert.ok(!Object.hasOwn(o, key), key);
  }
});

test('every integer const has a type, so no generator falls back to a float', () => {
  const consts = [...objects(buildCodegenView(sources()))].filter((o) => typeof o.const === 'number');
  const bodies = Object.values(load('engine-api.v1').$defs).filter((d) => d.properties?.api_version);
  assert.equal(consts.length, 1 + load('run-event.v1').oneOf.length + bodies.length);
  for (const o of consts) assert.equal(o.type, 'integer');
});

test('each event type is a closed object with its own named payload', () => {
  const view = buildCodegenView(sources());
  const variants = view.definitions.RunEvent.oneOf;
  assert.equal(variants.length, load('run-event.v1').oneOf.length);
  const payloads = new Set(variants.map((v) => v.properties.payload.$ref));
  assert.equal(payloads.size, variants.length);
  for (const v of variants) {
    assert.equal(v.additionalProperties, false);
    assert.deepEqual([...v.required].sort(), Object.keys(v.properties).sort());
  }
});

test('the source schemas are not modified', () => {
  const input = sources();
  buildCodegenView(input);
  assert.deepEqual(input, sources());
});

test('a keyword the view does not know stops the generation', () => {
  const input = sources();
  input.contract.$defs.agent.patternProperties = {};
  assert.throws(() => buildCodegenView(input), /patternProperties/);
});

test('an event variant that constrains more than type, source and payload stops the generation', () => {
  const input = sources();
  input.event.oneOf[0].properties.seq = { const: 1 };
  assert.throws(() => buildCodegenView(input), /contract_accepted/);
});

test('two definitions with one generated name stop the generation', () => {
  const input = sources();
  input.common.$defs.agent = { type: 'string' };
  assert.throws(() => buildCodegenView(input), /Agent/);
});
