// The codegen view: one self-contained schema that both type generators can read (ADR-C02 D1).
// It is for generating types only. Validation always uses the files in schema/, because the view
// drops what the generators cannot express.

// What the generators cannot express, or do not need.
const DROPPED = new Set(['if', 'then', 'else', 'x-max-bytes']);
const COPIED = new Set([
  'type', 'const', 'enum', 'pattern', 'minLength', 'maxLength', 'minimum', 'maximum',
  'minItems', 'maxItems', 'uniqueItems', 'required', 'additionalProperties', 'title', 'description',
]);
const VARIANT_KEYS = ['description', 'properties', 'title'];
const VARIANT_PROPERTIES = ['payload', 'source', 'type'];

const pascal = (snake) => snake.split('_').map((w) => w[0].toUpperCase() + w.slice(1)).join('');
const refTo = (name) => ({ $ref: `#/definitions/${name}` });
const mapValues = (object, f) => Object.fromEntries(Object.entries(object).map(([k, v]) => [k, f(v)]));
const sameKeys = (object, keys) => Object.keys(object).sort().join() === keys.join();

/** '#' is the contract and the event file an event; any other reference names a $defs entry. */
function convertRef(ref) {
  if (ref === '#') return refTo('RunContract');
  if (ref === 'run-event.v1.schema.json') return refTo('RunEvent');
  const name = /^(?:common\.schema\.json)?#\/\$defs\/([a-z0-9_]+)$/.exec(ref)?.[1];
  if (!name) throw new Error(`codegen view: unsupported $ref ${ref}`);
  return refTo(pascal(name));
}

function convertKeyword(key, value) {
  if (key === '$ref') return convertRef(value);
  if (key === 'properties') return { properties: mapValues(value, convert) };
  if (key === 'items') return { items: convert(value) };
  if (key === 'oneOf') return { oneOf: value.map(convert) };
  if (key === 'additionalProperties' && typeof value !== 'boolean') {
    throw new Error('codegen view: additionalProperties must be a boolean');
  }
  if (COPIED.has(key)) return { [key]: value };
  throw new Error(`codegen view: unknown keyword ${key}; teach scripts/codegen-view.mjs about it`);
}

/** Converts one schema. Without a type, typify reads an integer const as a float. */
function convert(schema) {
  const parts = Object.entries(schema)
    .filter(([key]) => !DROPPED.has(key))
    .map(([key, value]) => convertKeyword(key, value));
  const type = Number.isInteger(schema.const) ? { type: 'integer' } : {};
  return Object.assign({}, type, ...parts);
}

/** Merges the envelope into one variant, so that it is a closed object that names its payload. */
function eventVariant(event, variant) {
  const { title, description, properties } = variant;
  const usable = sameKeys(variant, VARIANT_KEYS) && sameKeys(properties, VARIANT_PROPERTIES)
    && properties.type.const === title;
  if (!usable) throw new Error(`codegen view: unexpected shape of event variant ${title}`);
  return {
    title: pascal(title),
    description,
    type: 'object',
    additionalProperties: false,
    required: event.required,
    properties: {
      ...mapValues(event.properties, convert),
      type: convert(properties.type),
      source: refTo('EventSource'),
      payload: refTo(`${pascal(title)}Payload`),
    },
  };
}

function eventDefinitions({ $schema, $id, title, discriminator, unevaluatedProperties, oneOf, ...event }) {
  const known = ['description', 'properties', 'required', 'type'];
  if (!sameKeys(event, known) || unevaluatedProperties !== false || discriminator?.propertyName !== 'type') {
    throw new Error('codegen view: unexpected shape of the Run Event schema');
  }
  return [
    ['EventSource', convert(event.properties.source)],
    ...oneOf.map((v) => [`${pascal(v.title)}Payload`, convert(v.properties.payload)]),
    ['RunEvent', { description: event.description, oneOf: oneOf.map((v) => eventVariant(event, v)) }],
  ];
}

function contractDefinitions({ $schema, $id, title, $defs, ...contract }) {
  return [
    ...Object.entries($defs).map(([name, schema]) => [pascal(name), convert(schema)]),
    ['RunContract', convert(contract)],
  ];
}

/** Files that are only a collection of named schemas. */
const sharedDefinitions = ({ $schema, $id, title, description, $defs, ...rest }) => {
  if (Object.keys(rest).length > 0) throw new Error(`codegen view: unexpected keywords beside $defs in ${title}`);
  return Object.entries($defs).map(([name, schema]) => [pascal(name), convert(schema)]);
};

/** Builds the view from the four parsed schema files, without changing them. */
export function buildCodegenView({ common, contract, event, api }) {
  const entries = [
    ...sharedDefinitions(common),
    ...contractDefinitions(contract),
    ...eventDefinitions(event),
    ...sharedDefinitions(api),
  ];
  const names = entries.map(([name]) => name);
  const repeated = names.find((name, i) => names.indexOf(name) !== i);
  if (repeated) throw new Error(`codegen view: two definitions are named ${repeated}`);
  return {
    $schema: 'http://json-schema.org/draft-07/schema#',
    $comment: 'Generated by `just gen-contracts` for the type generators. Never validate with this file.',
    definitions: Object.fromEntries(entries),
  };
}
