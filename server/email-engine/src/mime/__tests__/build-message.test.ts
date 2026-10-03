import { simpleParser } from 'mailparser';
import { describe, expect, it } from 'vitest';

import { buildMime, MimeBuildError } from '../build-message';
import type { MimeSource } from '../build-message';

const NOW = Date.UTC(2026, 9, 4, 10, 30);
const context = { date: NOW, defaultFromName: 'Scheduler', apiUrl: 'https://api.example.com' };
const ics = (method: 'REQUEST' | 'CANCEL') =>
  [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Scheduler//EN',
    `METHOD:${method}`,
    'BEGIN:VEVENT',
    'UID:abc@api.example.com',
    'SEQUENCE:1',
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n');

const source = (overrides: Partial<MimeSource> = {}): MimeSource => ({
  id: '0b8f3c3e-7a52-4f6e-9a1d-2f6c1d5e8a90',
  messageIdHdr: '<0b8f3c3e-7a52-4f6e-9a1d-2f6c1d5e8a90@example.com>',
  toEmail: 'sam@example.org',
  toName: 'Sam Lee',
  fromEmail: 'notifications@example.com',
  fromName: 'Asha Rao via Scheduler',
  replyTo: 'asha@example.net',
  subject: 'Confirmed: Intro with Asha Rao',
  category: 'TRANSACTIONAL',
  templateKey: 'booking.confirmed.invitee',
  htmlBody: '<p>Confirmed</p>',
  textBody: 'Confirmed',
  icsMethod: null,
  icsBody: null,
  unsubscribeToken: null,
  ...overrides,
});

/** The header block with folded lines joined (RFC 5322 §2.2.3). */
const unfold = (raw: Buffer) =>
  `${raw.toString('utf8').split('\r\n\r\n')[0] ?? ''}\r\n`.replace(/\r\n[ \t]+/g, ' ');
const lines = (raw: Buffer) => raw.toString('utf8').split('\r\n');
/** Content types of the MIME tree, depth-first, from the raw message. */
const contentTypes = (raw: Buffer) =>
  [...raw.toString('utf8').matchAll(/^Content-Type: ([^;\r\n]+)(?:;[^\r\n]*method=(\w+))?/gim)].map(
    ([, type, method]) => (method === undefined ? type : `${type ?? ''};method=${method}`),
  );

describe('buildMime', () => {
  it('writes the header policy and parses back', async () => {
    const raw = await buildMime(source(), context);
    const parsed = await simpleParser(raw);

    expect(parsed.messageId).toBe('<0b8f3c3e-7a52-4f6e-9a1d-2f6c1d5e8a90@example.com>');
    expect(parsed.date?.getTime()).toBe(NOW);
    expect(parsed.from?.value).toEqual([
      { name: 'Asha Rao via Scheduler', address: 'notifications@example.com' },
    ]);
    expect(parsed.to).toMatchObject({ value: [{ name: 'Sam Lee', address: 'sam@example.org' }] });
    expect(parsed.replyTo?.value).toEqual([{ name: '', address: 'asha@example.net' }]);
    expect(parsed.subject).toBe('Confirmed: Intro with Asha Rao');
    expect(parsed.headers.get('mime-version')).toBe('1.0');
    expect(parsed.headers.get('auto-submitted')).toBe('auto-generated');
    expect(parsed.headers.get('feedback-id')).toBe(
      'booking.confirmed.invitee:TRANSACTIONAL:scheduler',
    );
    expect(parsed.headers.get('x-scheduler-message-id')).toBe(
      '0b8f3c3e-7a52-4f6e-9a1d-2f6c1d5e8a90',
    );
    expect(parsed.headers.has('bcc')).toBe(false);
    expect(parsed.headers.has('return-path')).toBe(false);
    expect(parsed.headers.has('list-unsubscribe')).toBe(false);
    expect(parsed.text?.trim()).toBe('Confirmed');
    expect(parsed.html).toContain('<p>Confirmed</p>');
  });

  it('keeps the stored Message-ID across attempts; Date follows the attempt', async () => {
    const first = await simpleParser(await buildMime(source(), context));
    const retry = await simpleParser(
      await buildMime(source(), { ...context, date: NOW + 300_000 }),
    );

    expect(retry.messageId).toBe(first.messageId);
    expect(retry.date?.getTime()).toBe(NOW + 300_000);
  });

  it('uses the default sender name and omits Reply-To when the message has none', async () => {
    const parsed = await simpleParser(
      await buildMime(source({ fromName: null, replyTo: null, toName: null }), context),
    );

    expect(parsed.from?.value[0]?.name).toBe('Scheduler');
    expect(parsed.replyTo).toBeUndefined();
  });

  it('encodes a non-ASCII subject (RFC 2047) that round-trips', async () => {
    const raw = await buildMime(source({ subject: 'Réunion — 会議' }), context);

    expect(raw.toString('utf8')).toMatch(/^Subject: =\?UTF-8\?[QB]\?/m);
    expect((await simpleParser(raw)).subject).toBe('Réunion — 会議');
  });

  it('strips CR/LF from subject and names (header injection)', async () => {
    const parsed = await simpleParser(
      await buildMime(
        source({ subject: 'Hi\r\nBcc: x@evil.test', toName: 'Sam\r\nBcc: y@evil.test' }),
        context,
      ),
    );

    expect(parsed.headers.has('bcc')).toBe(false);
    expect(parsed.subject).toBe('Hi Bcc: x@evil.test');
  });

  it('a booking invite: mixed[alternative[text, html, calendar REQUEST], invite.ics]', async () => {
    const raw = await buildMime(source({ icsMethod: 'REQUEST', icsBody: ics('REQUEST') }), context);
    const parsed = await simpleParser(raw);

    expect(contentTypes(raw)).toEqual([
      'multipart/mixed',
      'multipart/alternative',
      'text/plain',
      'text/html',
      'text/calendar;method=REQUEST',
      'application/ics',
    ]);
    expect(parsed.attachments.map((a) => [a.filename, a.contentType])).toEqual(
      expect.arrayContaining([['invite.ics', 'application/ics']]),
    );
    const invite = parsed.attachments.find((a) => a.filename === 'invite.ics');
    expect(invite?.content.toString()).toContain('METHOD:REQUEST');
  });

  it('a cancellation carries method=CANCEL', async () => {
    const raw = await buildMime(source({ icsMethod: 'CANCEL', icsBody: ics('CANCEL') }), context);

    expect(contentTypes(raw)).toContain('text/calendar;method=CANCEL');
  });

  it('refuses a calendar part whose method disagrees with the .ics', async () => {
    await expect(
      buildMime(source({ icsMethod: 'CANCEL', icsBody: ics('REQUEST') }), context),
    ).rejects.toThrow(MimeBuildError);
    await expect(
      buildMime(source({ icsMethod: 'REQUEST', icsBody: null }), context),
    ).rejects.toThrow(MimeBuildError);
  });

  it('account mail and reminders are a plain multipart/alternative', async () => {
    const raw = await buildMime(
      source({ category: 'ACCOUNT', templateKey: 'account.reset-password' }),
      context,
    );

    expect(contentTypes(raw)).toEqual(['multipart/alternative', 'text/plain', 'text/html']);
  });

  it('a reminder carries List-Unsubscribe and List-Unsubscribe-Post; a confirmation neither', async () => {
    const reminder = await buildMime(
      source({
        category: 'REMINDER',
        templateKey: 'booking.reminder',
        unsubscribeToken: 'abc.def',
      }),
      context,
    );
    const confirmation = await buildMime(source({ unsubscribeToken: 'abc.def' }), context);

    const headers = unfold(reminder);
    expect(headers).toContain(
      'List-Unsubscribe: <https://api.example.com/api/v1/email/unsubscribe/abc.def>\r\n',
    );
    expect(headers).toContain('List-Unsubscribe-Post: List-Unsubscribe=One-Click\r\n');
    expect(confirmation.toString()).not.toMatch(/^List-Unsubscribe/im);
  });

  it('turns bare LF in bodies into CRLF (template text uses \\n)', async () => {
    const raw = await buildMime(
      source({ textBody: 'Line one\nLine two\n\n', htmlBody: '<p>a</p>\n<p>b</p>' }),
      context,
    );

    expect(raw.toString('latin1')).not.toMatch(/[^\r]\n|\r[^\n]/);
    expect((await simpleParser(raw)).text).toContain('Line one\nLine two');
  });

  it('uses CRLF everywhere and no line over 998 octets, even with a very long URL', async () => {
    const longUrl = `https://example.com/manage/${'x'.repeat(3000)}`;
    const raw = await buildMime(
      source({ htmlBody: `<a href="${longUrl}">Manage</a>`, textBody: longUrl }),
      context,
    );
    const text = raw.toString('utf8');

    expect(text.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
    expect(Math.max(...lines(raw).map((line) => Buffer.byteLength(line)))).toBeLessThanOrEqual(998);
    expect((await simpleParser(raw)).html).toContain(longUrl);
  });
});
