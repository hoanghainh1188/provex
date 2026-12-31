// Writes the codegen view and the TypeScript types to generated/. With --check it writes nothing
// and fails when the committed files are stale. The Rust types are written from the same view by
// engine/crates/provex-contract-codegen; `just gen-contracts` runs both.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { compile } from 'json-schema-to-typescript';
import { buildCodegenView } from './codegen-view.mjs';

const at = (path) => new URL(`../${path}`, import.meta.url);
const load = (name) => JSON.parse(readFileSync(at(`schema/${name}.schema.json`), 'utf8'));

const view = buildCodegenView({
  common: load('common'),
  contract: load('run-contract.v6'),
  event: load('run-event.v1'),
  api: load('engine-api.v1'),
});
// The generator always declares a type for the root, so give it a useful one.
const root = {
  ...view,
  description: 'Any document that crosses the boundary between the control plane and the engine.',
  oneOf: [
    'Envelope', 'RunContract', 'RunEvent',
    'StartRequest', 'PollRequest', 'PollResponse', 'StepResult', 'StopRequest', 'RunResult',
  ].map((name) => ({ $ref: `#/definitions/${name}` })),
};
const types = await compile(root, 'ContractDocument', {
  bannerComment: '// Generated from contracts/schema by `just gen-contracts`. Do not edit.',
  // Lengths are checked by the validator; as tuple types they only make the types hard to use.
  ignoreMinAndMaxItems: true,
  unreachableDefinitions: true,
});

const outputs = [
  ['generated/codegen.schema.json', `${JSON.stringify(view, null, 2)}\n`],
  ['generated/types.d.ts', types],
];

const read = (path) => {
  try {
    return readFileSync(at(path), 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
};

if (process.argv.includes('--check')) {
  const stale = outputs.filter(([path, text]) => read(path) !== text).map(([path]) => path);
  for (const path of stale) console.error(`FAIL contracts/${path} is stale: run \`just gen-contracts\``);
  if (stale.length === 0) console.log('ok   generated types');
  process.exitCode = stale.length === 0 ? 0 : 1;
} else {
  mkdirSync(at('generated'), { recursive: true });
  for (const [path, text] of outputs) writeFileSync(at(path), text);
  console.log(outputs.map(([path]) => `wrote contracts/${path}`).join('\n'));
}
