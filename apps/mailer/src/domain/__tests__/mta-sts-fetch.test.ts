import { createServer, request } from 'node:http';
import type { Server, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

import { afterEach, describe, expect, it } from 'vitest';

import { MtaStsFetchError } from '@scheduler/email-engine';

import { createMtaStsFetcher, MTA_STS_MAX_BYTES } from '../mta-sts-fetch';

/**
 * The fetcher's rules against a local server: the transport is plain http in tests (strict TLS is
 * the https default in production), and every host name resolves to 127.0.0.1.
 */
let server: Server | undefined;
let seenHost = '';
let seenPath = '';

afterEach(async () => {
  await new Promise<void>((resolve) => {
    if (server === undefined) resolve();
    else
      server.close(() => {
        resolve();
      });
  });
  server = undefined;
});

async function serve(handler: (res: ServerResponse) => void) {
  server = createServer((req, res) => {
    seenHost = req.headers.host ?? '';
    seenPath = req.url ?? '';
    handler(res);
  });
  await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return createMtaStsFetcher({
    request,
    port,
    timeoutMs: 300,
    // Node 22 asks with `all: true` (happy eyeballs) and then expects an array.
    lookup: ((
      _host: string,
      options: { all?: boolean },
      callback: (...args: unknown[]) => void,
    ) => {
      if (options.all === true) callback(null, [{ address: '127.0.0.1', family: 4 }]);
      else callback(null, '127.0.0.1', 4);
    }) as never,
  });
}

describe('MTA-STS policy fetcher', () => {
  it('fetches the policy from mta-sts.<domain>/.well-known/mta-sts.txt', async () => {
    const fetch = await serve((res) => {
      res
        .writeHead(200, { 'content-type': 'text/plain' })
        .end('version: STSv1\r\nmode: testing\r\n');
    });

    expect(await fetch('example.com')).toBe('version: STSv1\r\nmode: testing\r\n');
    expect(seenHost).toMatch(/^mta-sts\.example\.com/);
    expect(seenPath).toBe('/.well-known/mta-sts.txt');
  });

  it('refuses a redirect instead of following it', async () => {
    const fetch = await serve((res) => {
      res.writeHead(301, { location: 'https://evil.example/' }).end();
    });

    await expect(fetch('example.com')).rejects.toThrow(MtaStsFetchError);
    await expect(fetch('example.com')).rejects.toThrow(/redirect refused \(301\)/);
  });

  it('refuses a policy over 64 KB', async () => {
    const fetch = await serve((res) => {
      res.writeHead(200).end('x'.repeat(MTA_STS_MAX_BYTES + 1));
    });

    await expect(fetch('example.com')).rejects.toThrow(/larger than 64 KB/);
  });

  it('refuses other error statuses and times out on a silent server', async () => {
    const notFound = await serve((res) => {
      res.writeHead(404).end('nope');
    });
    await expect(notFound('example.com')).rejects.toThrow(/HTTP 404/);
  });

  it('times out on a server that never answers', async () => {
    const fetch = await serve(() => {
      // never responds
    });

    await expect(fetch('example.com')).rejects.toThrow(/timed out/);
  });
});
