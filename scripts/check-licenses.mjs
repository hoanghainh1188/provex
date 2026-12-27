// License rules of ADR-C01 section 6: Apache-2.0 for the repository, CC BY 4.0 for handbook/.
// Fails when a license file is missing, or a package manifest or container image label names
// another license, e.g. a package imported from governed-adlc-fw that still says MIT.
// Third-party paths listed in design/IMPORT.md are exempt: they keep their own license.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const LICENSE_ID = 'Apache-2.0';

const LICENSE_FILES = [
  ['LICENSE', [/^\s*Apache License\s+Version 2\.0/, /END OF TERMS AND CONDITIONS/], 'the full Apache-2.0 text'],
  ['NOTICE', [/^ProvEx$/m, /^Copyright \d{4} \S/m], 'the product name and a copyright line'],
  ['handbook/LICENSE.md', [/CC BY 4\.0/], 'CC BY 4.0'],
];

const IMPORT_RECORD = 'design/IMPORT.md';
const THIRD_PARTY_HEADING = '### Third-party material';

const LICENSED_FILES = [
  '**/package.json',
  '**/package.template.json',
  '**/Cargo.toml',
  '**/Dockerfile*',
  '.github/workflows/*',
].map((glob) => `:(glob)${glob}`);

/** Tracked and new files that name a license. Test fixtures are data, not our packages. */
export function listLicensedFiles(root) {
  const args = ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--'];
  const out = execFileSync('git', [...args, ...LICENSED_FILES], {
    cwd: root,
    encoding: 'utf8',
  });
  return out
    .split('\0')
    .filter((path) => path && !path.split('/').includes('fixtures') && existsSync(join(root, path)));
}

/** Paths of the third-party table in design/IMPORT.md; a row without a license does not count. */
export function thirdPartyPaths(root) {
  if (!existsSync(join(root, IMPORT_RECORD))) return [];
  const lines = readFileSync(join(root, IMPORT_RECORD), 'utf8').split(/\r?\n/);
  const start = lines.indexOf(THIRD_PARTY_HEADING);
  if (start < 0) return [];
  const section = lines.slice(start + 1);
  const end = section.findIndex((line) => line.startsWith('#'));
  return section
    .slice(0, end < 0 ? undefined : end)
    .map((line) => /^\| `([^`]+)` \|\s*[^|\s][^|]*\|/.exec(line)?.[1])
    .filter(Boolean);
}

/** A listed folder ends with "/" and covers what is in it; any other entry is one file. */
const covers = (listed, path) => (listed.endsWith('/') ? path.startsWith(listed) : path === listed);

function licenseFileProblems(root) {
  return LICENSE_FILES.flatMap(([path, patterns, expected]) => {
    if (!existsSync(join(root, path))) return [`${path}: missing`];
    const text = readFileSync(join(root, path), 'utf8');
    return patterns.every((p) => p.test(text)) ? [] : [`${path}: does not contain ${expected}`];
  });
}

function npmProblems(path, text) {
  let manifest;
  try {
    manifest = JSON.parse(text);
  } catch (error) {
    return [`${path}: invalid JSON (${error.message})`];
  }
  if (manifest === null || typeof manifest !== 'object') return [`${path}: not a JSON object`];
  const { license } = manifest;
  return license === LICENSE_ID ? [] : [`${path}: license is ${license ?? 'not set'}, expected ${LICENSE_ID}`];
}

/** Lines of one TOML table, or null when the manifest does not have it. */
function tomlTable(text, name) {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((line) => line.replace(/#.*/, '').trim() === `[${name}]`);
  if (start < 0) return null;
  const length = lines.slice(start + 1).findIndex((line) => /^\s*\[/.test(line));
  return lines.slice(start + 1, length < 0 ? undefined : start + 1 + length);
}

function cargoProblems(path, text) {
  const own = /^\s*license\s*=\s*"Apache-2\.0"\s*(#.*)?$/;
  const inherited = /^\s*license(\.workspace\s*=\s*true|\s*=\s*\{\s*workspace\s*=\s*true\s*\})\s*(#.*)?$/;
  const allowed = { 'workspace.package': [own], package: [own, inherited] };
  return Object.entries(allowed).flatMap(([name, patterns]) => {
    const table = tomlTable(text, name);
    if (table === null || table.some((line) => patterns.some((p) => p.test(line)))) return [];
    return [`${path}: [${name}] does not set license ${LICENSE_ID}`];
  });
}

/** Image labels are optional, but one that is set must be right. */
function imageLabelProblems(path, text) {
  const labels = [...text.matchAll(/org\.opencontainers\.image\.licenses["']?\s*[=:\s]\s*["']?([^\s"',\\]+)/g)];
  return labels
    .filter(([, license]) => license !== LICENSE_ID)
    .map(([, license]) => `${path}: image label license is ${license}, expected ${LICENSE_ID}`);
}

function problemsOf(path, text) {
  if (path.endsWith('.json')) return npmProblems(path, text);
  if (basename(path) === 'Cargo.toml') return cargoProblems(path, text);
  return imageLabelProblems(path, text);
}

/** Every license problem of the tree at `root`, one `path: reason` line each. */
export function checkLicenses(root, files) {
  const exempt = thirdPartyPaths(root);
  const problems = files
    .filter((path) => !exempt.some((listed) => covers(listed, path)))
    .flatMap((path) => problemsOf(path, readFileSync(join(root, path), 'utf8')));
  return [...licenseFileProblems(root), ...problems];
}

// realpath: import.meta.url is resolved, argv[1] is not (a symlinked checkout, macOS /var).
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const files = listLicensedFiles(root);
  const problems = checkLicenses(root, files);
  for (const problem of problems) console.error(`FAIL ${problem}`);
  if (problems.length === 0) console.log(`ok   licenses (${files.length} files)`);
  process.exitCode = problems.length ? 1 : 0;
}
