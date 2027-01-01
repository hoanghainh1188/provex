// The OpenTelemetry packages only work as one set (design/ADR-M35 §2.7). pnpm warns about an unmet
// peer and installs anyway, so an update of `@opentelemetry/api` alone would pass unnoticed.
import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { repoRoot } from '../workspace/helpers';

interface Manifest {
  version: string;
  dependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
}

const telemetry = path.join(repoRoot(), 'platform/packages/telemetry');
const manifest = (dir: string) =>
  JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')) as Manifest;

type Version = readonly [number, number, number];

function parseVersion(text: string): Version {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(text);
  if (!match) throw new Error(`not a plain version: ${text}`);
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

const compare = (a: Version, b: Version) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

/** The range forms these packages use: `^1.10.0` (major 1 or later) and `>=1.10.0 <1.11.0`. */
function inRange(version: string, range: string): boolean {
  const v = parseVersion(version);
  return range.split(' ').every((part) => {
    const match = /^(\^|>=|<)(\d+\.\d+\.\d+)$/.exec(part);
    if (!match) throw new Error(`range form not known to this test: ${range}`);
    const bound = parseVersion(match[2]!);
    if (match[1] === '<') return compare(v, bound) < 0;
    return compare(v, bound) >= 0 && (match[1] === '>=' || v[0] === bound[0]);
  });
}

describe('OpenTelemetry packages (ADR-M35 §2.7)', () => {
  const names = Object.keys(manifest(telemetry).dependencies ?? {}).filter((name) =>
    name.startsWith('@opentelemetry/'),
  );
  const installed = (name: string) => manifest(path.join(telemetry, 'node_modules', name));
  const api = installed('@opentelemetry/api').version;
  const withPeer = names.filter((name) => installed(name).peerDependencies?.['@opentelemetry/api']);

  it('reads the peer ranges', () => {
    expect(withPeer).toContain('@opentelemetry/sdk-trace');
    expect(inRange('1.10.0', '>=1.10.0 <1.11.0')).toBe(true);
    expect(inRange('1.11.0', '>=1.10.0 <1.11.0')).toBe(false);
    expect(inRange('2.0.0', '^1.10.0')).toBe(false);
  });

  it.each(withPeer)('%s accepts the installed @opentelemetry/api', (name) => {
    const range = installed(name).peerDependencies?.['@opentelemetry/api'] ?? '';
    expect(inRange(api, range), `${name} needs ${range}, installed ${api}`).toBe(true);
  });
});
