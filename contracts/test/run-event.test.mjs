import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ParseError, parseEvent } from '../src/index.mjs';

const load = (path) => JSON.parse(readFileSync(new URL(`../${path}.json`, import.meta.url), 'utf8'));
const schema = load('schema/run-event.v1.schema');
const typesOf = (source) => schema.oneOf
  .filter(({ properties }) => properties.source.enum.includes(source))
  .map(({ properties }) => properties.type.const);

test('the engine may send its own types and nothing the platform decides', () => {
  assert.deepEqual(typesOf('engine').sort(), [
    'agent_failed', 'agent_finished', 'agent_stopped', 'contract_accepted', 'contract_rejected',
    'engine_started', 'gate_step_finished', 'loop_detected', 'skill_loaded',
  ]);
});

test('a platform event is refused only because the engine says it', () => {
  const senders = { 'gate-evaluated': 'control', 'action-requested': 'runner', 'action-executed': 'runner', 'run-ended': 'control' };
  for (const [name, source] of Object.entries(senders)) {
    const { _expect, ...event } = load(`fixtures/invalid/event-engine-${name}`);
    assert.equal(_expect, 'schema');
    assert.throws(() => parseEvent(JSON.stringify(event)), ParseError);
    assert.equal(parseEvent(JSON.stringify({ ...event, source })).source, source);
  }
});
