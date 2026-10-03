import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { bounceKindOf } from '../bounce-kind';
import { parseDeliveryStatus, readInbound } from '../parse-reports';

const XID = '0b8f3c3e-7a52-4f6e-9a1d-2f6c1d5e8a90';
const MSGID = `<${XID}@example.com>`;
const VERP = 'b+0b8f3c3e7a524f6e9a1d2f6c1d5e8a90-abcdefghij@bounce.example.com';
const fixture = (name: string) =>
  readFileSync(new URL(`../__fixtures__/${name}`, import.meta.url), 'latin1')
    .replaceAll('{VERP}', VERP)
    .replaceAll('{MSGID}', MSGID)
    .replaceAll('{XID}', XID);
const original = { schedulerId: XID, messageIdHdr: MSGID };

describe('DSN fixtures', () => {
  it.each([
    ['postfix-dsn.eml', 'sam@example.org', '5.1.1', /User unknown/],
    ['gmail-dsn.eml', 'sam@gmail.com', '5.1.1', /does not exist/],
    ['exchange-dsn.eml', 'sam@contoso.com', '5.1.10', /RecipientNotFound/],
    ['exim-dsn.eml', 'full@example.net', '5.2.2', /Mailbox full/],
  ])('%s → failed %s for %s', (name, recipient, status, diagnostic) => {
    const report = readInbound(fixture(name));

    expect(report).toMatchObject({ kind: 'DSN', original });
    if (report.kind !== 'DSN') return;
    expect(report.recipients).toHaveLength(1);
    expect(report.recipients[0]).toMatchObject({ recipient, action: 'failed', status });
    expect(report.recipients[0]?.diagnostic).toMatch(diagnostic);
  });

  it('unfolds folded lines (Gmail Remote-MTA and Diagnostic-Code)', () => {
    const report = readInbound(fixture('gmail-dsn.eml'));

    expect(report.kind === 'DSN' && report.recipients[0]?.diagnostic).toBe(
      "smtp; 550-5.1.1 The email account that you tried to reach does not exist. Please try double-checking the recipient's email address for typos or unnecessary spaces. https://support.google.com/mail/?p=NoSuchUser",
    );
    expect(report.kind === 'DSN' && report.reportingMta).toBe('googlemail.com');
  });

  it('yields every recipient block of a multi-recipient DSN', () => {
    const report = readInbound(fixture('multi-recipient-dsn.eml'));

    expect(
      report.kind === 'DSN' && report.recipients.map((r) => [r.recipient, r.action, r.status]),
    ).toEqual([
      ['one@example.org', 'failed', '5.1.1'],
      ['two@example.org', 'delivered', '2.0.0'],
      ['three@example.org', 'failed', '5.7.1'],
    ]);
    expect(report.kind === 'DSN' && report.recipients[0]?.diagnostic).toBe(
      'smtp; 550 5.1.1 No such user here',
    );
  });

  it('supports message/global-delivery-status (RFC 6533)', () => {
    const report = readInbound(fixture('global-dsn.eml'));

    expect(report).toMatchObject({
      kind: 'DSN',
      recipients: [{ action: 'failed', status: '5.1.1' }],
    });
  });

  it('reads a delayed DSN', () => {
    expect(readInbound(fixture('delayed-dsn.eml'))).toMatchObject({
      kind: 'DSN',
      recipients: [{ action: 'delayed', status: '4.4.1' }],
    });
  });

  it('classifies a plain-text bounce (qmail) as a DSN with 5.1.1', () => {
    expect(readInbound(fixture('qmail-plain.eml'))).toMatchObject({
      kind: 'DSN',
      recipients: [{ recipient: 'gone@example.biz', action: 'failed', status: '5.1.1' }],
      original,
    });
  });

  it('ignores per-message fields without a recipient and tolerates junk', () => {
    expect(parseDeliveryStatus('Reporting-MTA: dns; x\r\n\r\nAction: failed\r\n')).toEqual({
      reportingMta: 'x',
      recipients: [],
    });
    expect(
      parseDeliveryStatus('Final-Recipient: rfc822; a@b\r\nAction: exploded\r\nStatus: bogus'),
    ).toMatchObject({
      recipients: [{ recipient: 'a@b', action: null, status: null }],
    });
  });
});

describe('ARF fixtures', () => {
  it('Yahoo CFL: abuse, recipient given', () => {
    expect(readInbound(fixture('yahoo-arf.eml'))).toMatchObject({
      kind: 'ARF',
      feedbackType: 'abuse',
      originalRcptTo: 'sam@yahoo.com',
      sourceIp: '192.0.2.25',
      original,
    });
  });

  it('Microsoft JMRP: abuse, recipient redacted, original matched by headers', () => {
    expect(readInbound(fixture('jmrp-arf.eml'))).toMatchObject({
      kind: 'ARF',
      feedbackType: 'abuse',
      originalRcptTo: null,
      original,
    });
  });

  it('not-spam reports, matched by Message-ID only', () => {
    expect(readInbound(fixture('not-spam-arf.eml'))).toMatchObject({
      kind: 'ARF',
      feedbackType: 'not-spam',
      original: { schedulerId: null, messageIdHdr: MSGID },
    });
  });
});

describe('everything else', () => {
  it('an out-of-office reply is AUTO_REPLY', () => {
    expect(readInbound(fixture('auto-reply.eml'))).toEqual({ kind: 'AUTO_REPLY' });
  });

  it('a human reply is UNKNOWN', () => {
    expect(readInbound(fixture('unknown.eml'))).toEqual({ kind: 'UNKNOWN' });
  });
});

describe('bounceKindOf', () => {
  it.each([
    ['5.1.1', 'hard'],
    ['5.2.2', 'soft'],
    ['5.7.1', 'policy'],
    [null, 'hard'],
  ] as const)('%s → %s', (status, kind) => {
    expect(bounceKindOf(status)).toBe(kind);
  });
});
