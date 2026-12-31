// Runs every fixture through the parse functions of the package (README section 4).
// fixtures/valid/*   must be accepted.
// fixtures/invalid/* must be refused; the file names its expected failure in "_expect" (stripped
// before the check), e.g. "schema", "size" or "I3".
import { fixtures, verdict } from '../parity/verdict.mjs';

let failed = 0;
for (const { dir, name, kind, expect, document } of fixtures()) {
  const got = verdict(kind, JSON.stringify(document));
  const ok = got === expect;
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${dir}/${name}  (expected ${expect}, got ${got})`);
}
process.exit(failed ? 1 : 0);
