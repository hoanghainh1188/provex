// #118: the limits of what the runner reads from an engine: answers over HTTP and the queue file.
import http from 'node:http';
import type { AddressInfo } from 'node:net';

import { ENGINE_API_MAX_BYTES } from '@provex/contracts';
import { afterEach, describe, expect, it } from 'vitest';

import { EngineClient, EngineSilent } from '../../apps/runner/src/engine/client.js';
import { packTar } from '../../apps/runner/src/workspace/tar.js';
import { untarFile } from '../../apps/runner/src/workspace/untar.js';

describe('EngineClient', () => {
  let server: http.Server | undefined;
  let requests = 0;
  afterEach(() => {
    server?.closeAllConnections();
    server?.close();
  });
  const client = async (answer: (res: http.ServerResponse) => void) => {
    requests = 0;
    server = http.createServer((_, res) => {
      requests += 1;
      answer(res);
    });
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    return new EngineClient({ baseUrl: `http://127.0.0.1:${String(port)}`, sessionKey: 'k' });
  };
  const signal = new AbortController().signal;

  it('refuses an answer over the size limit', async () => {
    const big = Buffer.alloc(ENGINE_API_MAX_BYTES.poll_response + 1, ' ');
    const c = await client((res) => res.end(big));
    await expect(c.poll(0, 10_000, signal)).rejects.toMatchObject({ reason: 'invalid_event' });
  });

  it('never follows a redirect with the session key', async () => {
    const c = await client((res) => res.writeHead(307, { location: '/elsewhere' }).end());
    await expect(c.poll(0, 1_000, signal)).rejects.toBeInstanceOf(EngineSilent);
    expect(requests).toBe(1);
  });
});

describe('untarFile', () => {
  const file = (path: string, size = 3) =>
    packTar([{ type: 'file', path, content: Buffer.alloc(size, 'x') }]);

  it('reads the one file', async () => {
    expect((await untarFile([file('q')], 'q', 10)).toString()).toBe('xxx');
  });

  it.each([
    ['a link', packTar([{ type: 'symlink', path: 'q', target: '/etc/passwd' }]), 'archive_invalid'],
    ['a folder', packTar([{ type: 'dir', path: 'q' }]), 'archive_invalid'],
    ['another name', file('other'), 'archive_invalid'],
    ['a file that is too large', file('q', 11), 'too_large'],
    ['a cut archive', file('q').subarray(0, 513), 'archive_invalid'],
  ])('refuses %s', async (_, archive, code) => {
    await expect(untarFile([archive], 'q', 10)).rejects.toMatchObject({
      key: `runner.workspace.${code}`,
    });
  });
});
