import { createConnection } from 'node:net';

import { pino } from 'pino';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { encodeVerp } from '@scheduler/email-engine';
import type { InboundPayload } from '@scheduler/jobs';

import { SmtpSession } from '../../outbound/smtp-session';
import { classifyRecipient, createReturnPathDomains } from '../addresses';
import { createBounceListener } from '../smtp-listener';
import type { ListenerDeps } from '../smtp-listener';

const SECRET = 'v'.repeat(32);
const ID = '0b8f3c3e-7a52-4f6e-9a1d-2f6c1d5e8a90';
const DOMAINS = new Set(['bounce.example.com']);
const VERP = encodeVerp(ID, 'bounce.example.com', SECRET);
const DSN = Buffer.from(
  'From: MAILER-DAEMON@mx.example.org\r\nSubject: Undelivered Mail\r\n\r\nbounce\r\n',
);

const closers: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(closers.splice(0).map((close) => close()));
});

async function listener(overrides: Partial<ListenerDeps> = {}) {
  const enqueue = vi.fn<ListenerDeps['enqueue']>().mockResolvedValue(undefined);
  const server = createBounceListener({
    port: 0,
    host: '127.0.0.1',
    name: 'mail.example.com',
    verpSecret: SECRET,
    returnPathDomains: () => Promise.resolve(DOMAINS),
    allowMessage: () => Promise.resolve(true),
    enqueue,
    now: () => Date.UTC(2026, 9, 4, 10),
    logger: pino({ level: 'silent' }),
    ...overrides,
  });
  const port = await server.listen();
  closers.push(server.close);
  return { port, enqueue };
}

async function send(port: number, to: string, raw = DSN) {
  const session = await SmtpSession.open({
    host: '127.0.0.1',
    port,
    secure: false,
    starttls: 'none',
    heloName: 'mx.example.org',
  });
  const result = await session.send({ from: '', to }, raw);
  session.quit();
  return result;
}

describe('bounce listener', () => {
  it('accepts a valid VERP and queues the report with its envelope facts', async () => {
    const { port, enqueue } = await listener();

    expect(await send(port, VERP)).toMatchObject({ type: 'reply', code: 250 });
    expect(enqueue).toHaveBeenCalledWith<[InboundPayload]>({
      raw: DSN.toString('latin1'),
      rcpt: VERP,
      remoteIp: '127.0.0.1',
      heloName: 'mx.example.org',
      receivedAt: '2026-10-04T10:00:00Z',
    });
  });

  it('accepts the feedback-loop address', async () => {
    const { port } = await listener();

    expect(await send(port, 'fbl@bounce.example.com')).toMatchObject({ code: 250 });
  });

  it.each([
    ['someone@bounce.example.com', 'an ordinary local part'],
    ['b+0b8f3c3e7a524f6e9a1d2f6c1d5e8a90-aaaaaaaaaa@bounce.example.com', 'a forged VERP'],
    [VERP.replace('bounce.example.com', 'example.net'), 'another domain (no relaying)'],
  ])('rejects %s (%s) with 550', async (rcpt) => {
    const { port, enqueue } = await listener();

    expect(await send(port, rcpt)).toMatchObject({ type: 'reply', code: 550 });
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('rejects an oversized message with 552', async () => {
    const { port, enqueue } = await listener({ maxBytes: 1024 });

    expect(
      await send(port, VERP, Buffer.from(`Subject: big\r\n\r\n${'x'.repeat(4096)}\r\n`)),
    ).toMatchObject({ code: 552 });
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('answers 451 when the report cannot be queued (the sender retries)', async () => {
    const { port } = await listener({ enqueue: () => Promise.reject(new Error('redis down')) });

    expect(await send(port, VERP)).toMatchObject({ code: 451 });
  });

  it('answers 421 to a peer over its rate limit', async () => {
    const { port } = await listener({ allowMessage: () => Promise.resolve(false) });

    expect(await send(port, VERP)).toMatchObject({ code: 421 });
  });

  it('offers no AUTH (and no STARTTLS without a certificate)', async () => {
    const { port } = await listener();
    const lines = await new Promise<string>((resolve) => {
      const socket = createConnection(port, '127.0.0.1');
      let text = '';
      let greeted = false;
      const onData = (chunk: Buffer) => {
        text += chunk.toString();
        if (!greeted && text.startsWith('220')) {
          greeted = true;
          socket.write('EHLO probe.example.org\r\n');
        }
        if (text.includes('\r\n250 ')) {
          socket.off('data', onData);
          socket.end('QUIT\r\n');
          resolve(text);
        }
      };
      socket.on('data', onData);
    });

    expect(lines).not.toMatch(/AUTH/);
    expect(lines).not.toMatch(/STARTTLS/);
  });
});

describe('addresses', () => {
  it('classifies VERP, feedback-loop and unknown addresses', () => {
    expect(classifyRecipient(VERP.toUpperCase(), DOMAINS, SECRET)).toEqual({
      kind: 'verp',
      messageId: ID,
    });
    expect(classifyRecipient('FBL@Bounce.Example.com', DOMAINS, SECRET)).toEqual({
      kind: 'feedback-loop',
    });
    expect(classifyRecipient('no-at-sign', DOMAINS, SECRET)).toEqual({ kind: 'unknown' });
  });

  it('caches the return-path domains for 5 minutes, always including the default', async () => {
    let now = 0;
    const list = vi.fn().mockResolvedValue(['Bounce.Other.com']);
    const domains = createReturnPathDomains({ list, defaultDomain: 'example.com', now: () => now });

    expect([...(await domains())].sort()).toEqual(['bounce.example.com', 'bounce.other.com']);
    await domains();
    now += 5 * 60_000;
    await domains();
    expect(list).toHaveBeenCalledTimes(2);
  });
});
