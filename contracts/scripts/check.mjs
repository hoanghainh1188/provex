// Validates every fixture against the schemas and the code-level invariants (README section 4).
// fixtures/valid/*   must pass both.
// fixtures/invalid/* must fail; the file names its expected failure in "_expect" (stripped before
// the check), e.g. "schema" or "I3".
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';
import { contractInvariants } from './invariants.mjs';

const root = new URL('..', import.meta.url).pathname;
const load = (p) => JSON.parse(readFileSync(join(root, p), 'utf8'));

const ajv = new Ajv2020({ strict: true, allErrors: true, discriminator: true });
ajv.addSchema(load('schema/common.schema.json'));
ajv.addSchema(load('schema/run-contract.v6.schema.json'));
ajv.addSchema(load('schema/run-event.v1.schema.json'));
const validators = {
  contract: ajv.getSchema('https://provex.dev/schema/run-contract.v6.schema.json'),
  envelope: ajv.getSchema('https://provex.dev/schema/run-contract.v6.schema.json#/$defs/envelope'),
  event: ajv.getSchema('https://provex.dev/schema/run-event.v1.schema.json'),
};

let failed = 0;
const report = (ok, file, msg) => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${file}${msg ? `  (${msg})` : ''}`);
};

for (const dir of ['valid', 'invalid']) {
  for (const name of readdirSync(join(root, 'fixtures', dir)).sort()) {
    const raw = load(`fixtures/${dir}/${name}`);
    const expect = raw._expect;
    delete raw._expect;
    const kind = name.startsWith('event') ? 'event' : name.startsWith('envelope') ? 'envelope' : 'contract';
    const v = validators[kind];
    const shapeOk = v(raw);
    let got = shapeOk ? null : 'schema';
    if (shapeOk && kind !== 'event') got = contractInvariants(kind === 'envelope' ? raw.contract : raw);
    if (dir === 'valid') report(got === null, `valid/${name}`, got && (got === 'schema' ? ajv.errorsText(v.errors) : got));
    else report(got === expect, `invalid/${name}`, `expected ${expect}, got ${got ?? 'pass'}`);
  }
}
process.exit(failed ? 1 : 0);
