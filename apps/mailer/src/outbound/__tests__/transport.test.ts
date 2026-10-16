import { afterEach, describe, expect, it } from 'vitest';

import { startFakeSmtp } from '@scheduler/testing';
import type { FakeSmtp, FakeSmtpOptions } from '@scheduler/testing';

import type { MxResult } from '../mx-resolver';
import { createSmtpPool } from '../smtp-pool';
import { createDirectTransport, createRelayTransport } from '../transport';

const RAW = Buffer.from(
  'From: n@example.com\r\nTo: sam@example.test\r\nSubject: hi\r\n\r\nHello\r\n',
);
const request = {
  envelopeFrom: 'b+abc-def@bounce.example.com',
  recipient: 'sam@example.test',
  raw: RAW,
};
const servers: FakeSmtp[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()));
});

async function fake(options: FakeSmtpOptions = {}) {
  const server = await startFakeSmtp(options);
  servers.push(server);
  return server;
}

const mxTo =
  (...hosts: string[]) =>
  () =>
    Promise.resolve<MxResult>({
      kind: 'hosts',
      hosts: hosts.map((exchange, priority) => ({ exchange, priority })),
    });

function direct(port: number, resolveMx = mxTo('127.0.0.1'), maxPerHost = 2) {
  const pool = createSmtpPool({ maxPerHost, idleMs: 1_000 });
  return {
    pool,
    transport: createDirectTransport({ resolveMx, pool, heloName: 'mail.example.com', port }),
  };
}

describe('direct transport', () => {
  it('delivers over SMTP with the VERP envelope sender', async () => {
    const server = await fake();
    const { transport, pool } = direct(server.port);

    const result = await transport.deliver(request);
    pool.close();

    expect(result).toMatchObject({
      kind: 'attempt',
      result: { type: 'reply', code: 250 },
      mxHost: '127.0.0.1',
      tls: null,
    });
    expect(server.received).toMatchObject([
      { mailFrom: request.envelopeFrom, recipients: ['sam@example.test'] },
    ]);
    expect(server.received[0]?.raw.toString()).toContain('Hello');
  });

  it('upgrades with STARTTLS when offered and accepts a self-signed certificate', async () => {
    const server = await fake({ tls: true });
    const { transport, pool } = direct(server.port);

    const result = await transport.deliver(request);
    pool.close();

    expect(result).toMatchObject({ result: { code: 250 }, tls: { authorized: false } });
    expect(result.kind === 'attempt' && result.tls?.version).toMatch(/^TLSv1\.[23]$/);
    expect(server.received[0]?.secure).toBe(true);
  });

  it('reuses a pooled connection for the next message', async () => {
    const server = await fake();
    const { transport, pool } = direct(server.port);

    await transport.deliver(request);
    await transport.deliver(request);
    pool.close();

    expect(server.received).toHaveLength(2);
    expect(server.connections()).toBe(1);
  });

  it('returns the reply of a 4xx/5xx and never reuses a connection after 421', async () => {
    const replies = [
      { code: 421, message: '4.7.0 Try again later' },
      { code: 250, message: 'OK' },
    ];
    const server = await fake({ script: () => replies.shift() ?? { code: 250, message: 'OK' } });
    const { transport, pool } = direct(server.port);

    const first = await transport.deliver(request);
    await transport.deliver(request);
    pool.close();

    expect(first).toMatchObject({ result: { type: 'reply', code: 421 } });
    expect(server.connections()).toBe(2);
  });

  it('a 5xx at RCPT comes back as a reply', async () => {
    const server = await fake({
      script: () => ({ code: 550, message: '5.1.1 User unknown (RCPT)' }),
    });
    const { transport, pool } = direct(server.port);

    const result = await transport.deliver(request);
    pool.close();

    expect(result).toMatchObject({ result: { type: 'reply', code: 550 } });
    expect(result.kind === 'attempt' && result.result.response).toContain('5.1.1');
  });

  it('a connection dropped mid-DATA is a connection failure, not a reply', async () => {
    const server = await fake({ script: () => 'drop' });
    const { transport, pool } = direct(server.port);

    const result = await transport.deliver(request);
    pool.close();

    expect(result).toMatchObject({ kind: 'attempt', result: { type: 'connection' } });
    expect(server.received).toEqual([]);
  });

  it('skips an unreachable MX host for the next one', async () => {
    const server = await fake();
    // The fake listens on IPv4 only: ::1 on the same port refuses at once.
    const { transport, pool } = direct(server.port, mxTo('::1', '127.0.0.1'));

    const result = await transport.deliver(request);
    pool.close();

    expect(result).toMatchObject({ result: { code: 250 }, mxHost: '127.0.0.1' });
  });

  it('reports a connection failure when every host is down', async () => {
    const { transport, pool } = direct(1, mxTo('127.0.0.1'));

    const result = await transport.deliver(request);
    pool.close();

    expect(result).toMatchObject({
      kind: 'attempt',
      result: { type: 'connection' },
      mxHost: '127.0.0.1',
    });
  });

  it('passes null MX and NXDOMAIN through; DNS trouble is temporary', async () => {
    const nullMx = createDirectTransport({
      resolveMx: () => Promise.resolve({ kind: 'null-mx' }),
      pool: createSmtpPool({ maxPerHost: 1 }),
      heloName: 'h',
    });
    const tempFail = createDirectTransport({
      resolveMx: () => Promise.resolve({ kind: 'temp-fail', error: 'ESERVFAIL' }),
      pool: createSmtpPool({ maxPerHost: 1 }),
      heloName: 'h',
    });

    expect(await nullMx.deliver(request)).toEqual({ kind: 'null-mx' });
    expect(await tempFail.deliver(request)).toMatchObject({
      result: { type: 'connection', response: 'DNS: ESERVFAIL' },
    });
  });

  it('limits connections per host; extra senders wait their turn', async () => {
    const server = await fake({ dataDelayMs: 100 });
    const { transport, pool } = direct(server.port, mxTo('127.0.0.1'), 1);

    const results = await Promise.all([
      transport.deliver(request),
      transport.deliver(request),
      transport.deliver(request),
    ]);
    pool.close();

    expect(
      results.every((result) => result.kind === 'attempt' && result.result.type === 'reply'),
    ).toBe(true);
    expect(server.connections()).toBe(1);
  });
});

describe('relay transport', () => {
  it('sends everything to the smarthost without TLS', async () => {
    const server = await fake({ tls: true });
    const pool = createSmtpPool({ maxPerHost: 1 });
    const relay = createRelayTransport({
      pool,
      host: '127.0.0.1',
      port: server.port,
      secure: false,
      heloName: 'localhost',
    });

    const result = await relay.deliver({ ...request, recipient: 'anyone@gmail.com' });
    pool.close();

    expect(result).toMatchObject({ result: { code: 250 }, mxHost: '127.0.0.1', tls: null });
    expect(server.received[0]?.recipients).toEqual(['anyone@gmail.com']);
  });

  it('reports an unreachable relay as a connection failure', async () => {
    const pool = createSmtpPool({ maxPerHost: 1 });
    const relay = createRelayTransport({
      pool,
      host: '127.0.0.1',
      port: 1,
      secure: false,
      heloName: 'localhost',
    });

    expect(await relay.deliver(request)).toMatchObject({ result: { type: 'connection' } });
  });

  describe('with a login (your own mailbox, e.g. Gmail on 587)', () => {
    const auth = { user: 'me@example.com', pass: 'app-password' };
    const login = (port: number, pass = auth.pass) => {
      const pool = createSmtpPool({ maxPerHost: 1 });
      const relay = createRelayTransport({
        pool,
        host: '127.0.0.1',
        port,
        secure: false,
        heloName: 'localhost',
        auth: { user: auth.user, pass },
        // The fake server's certificate is self-signed; real relays are always verified.
        verifyTls: false,
      });
      return { pool, relay };
    };

    it('upgrades with STARTTLS, logs in, then sends', async () => {
      const server = await fake({ tls: true, auth });
      const { pool, relay } = login(server.port);

      const result = await relay.deliver(request);
      pool.close();

      expect(result).toMatchObject({ result: { type: 'reply', code: 250 } });
      expect(server.received[0]?.secure).toBe(true);
    });

    it('never sends the password over a relay without TLS', async () => {
      const server = await fake({ tls: false });
      const { pool, relay } = login(server.port);

      const result = await relay.deliver(request);
      pool.close();

      expect(result).toMatchObject({ result: { type: 'tls' } });
      expect(server.received).toEqual([]);
    });

    it('treats a rejected login as temporary, so mail waits for the fix instead of bouncing', async () => {
      const server = await fake({ tls: true, auth });
      const { pool, relay } = login(server.port, 'wrong');

      const result = await relay.deliver(request);
      pool.close();

      expect(result).toMatchObject({ result: { type: 'connection' } });
      expect(result.kind === 'attempt' && result.result.response).toMatch(/login failed/i);
      expect(server.received).toEqual([]);
    });
  });
});
