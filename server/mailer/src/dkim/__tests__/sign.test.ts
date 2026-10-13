import { dkimVerify } from 'mailauth';
import { beforeAll, describe, expect, it } from 'vitest';

import { buildMime } from '@scheduler/email-engine';
import type { MimeSource } from '@scheduler/email-engine';
import { rewriteForTracking } from '@scheduler/email-engine/tracking';

import { DkimSignError, signMessage } from '../sign';
import type { DkimKey } from '../sign';

import { ed25519KeyPair, rsaKeyPair, stubDkimResolver } from './test-keys';
import type { TestKeyPair } from './test-keys';

const DOMAIN = 'example.com';
const SIGN_TIME = new Date('2026-10-04T10:00:00Z');
let rsa: TestKeyPair;
let ed: TestKeyPair;

beforeAll(() => {
  rsa = rsaKeyPair();
  ed = ed25519KeyPair();
});

const rsaKey = (): DkimKey => ({
  domain: DOMAIN,
  selector: 's2026a',
  privateKey: rsa.privateKey,
  algorithm: 'rsa-sha256',
});
const edKey = (): DkimKey => ({
  domain: DOMAIN,
  selector: 's2026e',
  privateKey: ed.privateKey,
  algorithm: 'ed25519-sha256',
});

const resolver = () =>
  stubDkimResolver({
    [`s2026a._domainkey.${DOMAIN}`]: { key: rsa, type: 'rsa' },
    [`s2026e._domainkey.${DOMAIN}`]: { key: ed, type: 'ed25519' },
  });

const source: MimeSource = {
  id: '0b8f3c3e-7a52-4f6e-9a1d-2f6c1d5e8a90',
  messageIdHdr: '<0b8f3c3e-7a52-4f6e-9a1d-2f6c1d5e8a90@example.com>',
  toEmail: 'sam@example.org',
  toName: 'Sam Lee',
  fromEmail: `notifications@${DOMAIN}`,
  fromName: 'Asha Rao via Scheduler',
  replyTo: null,
  subject: 'Reminder: Intro in 1 hour',
  category: 'REMINDER',
  templateKey: 'booking.reminder',
  htmlBody: '<p>Soon</p>',
  textBody: 'Soon',
  icsMethod: null,
  icsBody: null,
  unsubscribeToken: 'abc.def',
};

const unsigned = () =>
  buildMime(source, {
    date: SIGN_TIME.getTime(),
    defaultFromName: 'Scheduler',
    apiUrl: 'https://api.example.com',
  });
const verify = async (raw: Buffer) =>
  (await dkimVerify(raw, { resolver: resolver(), curTime: SIGN_TIME })).results;
const statusOf = async (raw: Buffer) => (await verify(raw)).map((result) => result.status.result);

/** Inserts a header line right after the DKIM-Signature block. */
const withHeader = (raw: Buffer, line: string) => {
  const text = raw.toString();
  const at = text.indexOf('\r\nFrom:') + 2;
  return Buffer.from(`${text.slice(0, at)}${line}\r\n${text.slice(at)}`);
};

describe('signMessage', () => {
  it('produces a signature that verifies (rsa-sha256, relaxed/relaxed)', async () => {
    const signed = signMessage(await unsigned(), [rsaKey()], SIGN_TIME);

    const [result] = await verify(signed);
    expect(result?.status.result).toBe('pass');
    expect(result?.signingDomain).toBe(DOMAIN);
    expect(signed.toString()).toMatch(/^DKIM-Signature: .*a=rsa-sha256/s);
    expect(signed.toString()).toMatch(/c=relaxed\/relaxed/);
  });

  it('covers the List-Unsubscribe headers, oversigns From and has no l= tag', async () => {
    const signed = signMessage(await unsigned(), [rsaKey()], SIGN_TIME);
    const signature =
      signed
        .toString()
        .split(/\r\n(?=[^\s])/)[0]
        ?.replace(/\r\n\s+/g, '') ?? '';
    const headerList = /\bh=([^;]+)/.exec(signature)?.[1]?.trim().toLowerCase().split(':') ?? [];

    expect(headerList.filter((name) => name === 'from')).toHaveLength(2);
    expect(headerList).toEqual(
      expect.arrayContaining(['list-unsubscribe', 'list-unsubscribe-post', 'feedback-id']),
    );
    expect(signature).not.toMatch(/;\s*l=/);
  });

  it('verifies a tracked message: the rewrite happens before signing (Phase 10 M8)', async () => {
    const { html } = rewriteForTracking(
      '<html><body><p>Soon</p><a href="https://meet.google.com/abc-defg-hij">Join</a></body></html>',
      {
        skipOrigins: ['https://scheduler.example.com', 'https://api.example.com'],
        clickUrl: (index) => `https://api.example.com/api/v1/email/t/c/tok${String(index)}`,
        pixelUrl: 'https://api.example.com/api/v1/email/t/o/pix.gif',
      },
    );
    const tracked = await buildMime(
      { ...source, htmlBody: html },
      {
        date: SIGN_TIME.getTime(),
        defaultFromName: 'Scheduler',
        apiUrl: 'https://api.example.com',
      },
    );

    const signed = signMessage(tracked, [rsaKey()], SIGN_TIME);

    expect(await statusOf(signed)).toEqual(['pass']);
    expect(signed.toString()).toContain('/api/v1/email/t/c/tok0');
  });

  it('fails verification when the body is tampered with', async () => {
    const signed = signMessage(await unsigned(), [rsaKey()], SIGN_TIME).toString();

    expect(await statusOf(Buffer.from(signed.replace('Soon', 'Click here')))).not.toContain('pass');
  });

  it('fails verification when a second From is added', async () => {
    const signed = signMessage(await unsigned(), [rsaKey()], SIGN_TIME);

    expect(await statusOf(withHeader(signed, 'From: attacker@evil.test'))).not.toContain('pass');
  });

  it('fails verification when List-Unsubscribe is changed', async () => {
    const signed = signMessage(await unsigned(), [rsaKey()], SIGN_TIME).toString();

    expect(
      await statusOf(Buffer.from(signed.replace('/unsubscribe/abc.def', '/unsubscribe/evil'))),
    ).toEqual(['fail']);
  });

  it('adds a second ed25519-sha256 signature when given; both verify', async () => {
    const signed = signMessage(await unsigned(), [rsaKey(), edKey()], SIGN_TIME);

    expect(signed.toString().match(/^DKIM-Signature:/gm)).toHaveLength(2);
    expect(await statusOf(signed)).toEqual(['pass', 'pass']);
  });

  it('leaves the message unsigned when there is no key', async () => {
    const raw = await unsigned();

    expect(signMessage(raw, [], SIGN_TIME)).toBe(raw);
  });

  it('fails verification when Reply-To (absent when signed) is added', async () => {
    const signed = signMessage(await unsigned(), [rsaKey()], SIGN_TIME);

    expect(await statusOf(withHeader(signed, 'Reply-To: attacker@evil.test'))).not.toContain(
      'pass',
    );
  });

  it('verifies a signed invite with non-ASCII text and a calendar part', async () => {
    const raw = await buildMime(
      {
        ...source,
        subject: 'Réunion — 会議',
        textBody: 'Bonjour  \t à tous\n\n\n',
        icsMethod: 'REQUEST',
        icsBody: 'BEGIN:VCALENDAR\r\nMETHOD:REQUEST\r\nEND:VCALENDAR\r\n',
      },
      {
        date: SIGN_TIME.getTime(),
        defaultFromName: 'Scheduler',
        apiUrl: 'https://api.example.com',
      },
    );

    expect(await statusOf(signMessage(raw, [rsaKey()], SIGN_TIME))).toEqual(['pass']);
  });

  it('throws DkimSignError (without key material) for an unusable key', async () => {
    const raw = await unsigned();
    let error: unknown;
    try {
      signMessage(raw, [{ ...rsaKey(), privateKey: 'not a key' }], SIGN_TIME);
    } catch (caught) {
      error = caught;
    }

    expect(error).toBeInstanceOf(DkimSignError);
    expect((error as Error).message).not.toContain('PRIVATE KEY');
  });
});
