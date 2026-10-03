import { describe, expect, it } from 'vitest';

import { parseFeedbackReport, readInbound } from '../parse-reports';

const message = (headers: string[], body = 'Hello') => [...headers, '', body, ''].join('\r\n');
const report = (type: string, parts: string[]) =>
  message(
    ['MIME-Version: 1.0', `Content-Type: multipart/report; report-type=${type}; boundary="b"`],
    [...parts.map((part) => `--b\r\n${part}`), '--b--'].join('\r\n'),
  );

describe('auto-reply detection', () => {
  it.each([
    ['X-Autoreply', ['X-Autoreply: yes']],
    ['X-Autorespond', ['X-Autorespond: on']],
    ['Precedence: auto_reply', ['Precedence: auto_reply']],
    ['an out-of-office subject', ['Subject: Out of office until Monday']],
    ['an automatic-reply subject', ['Subject: Automatic reply: hello']],
    ['Auto-Submitted: auto-replied', ['Auto-Submitted: auto-replied (vacation)']],
  ])('recognises %s', (_label, headers) => {
    expect(readInbound(message(['From: a@b.test', ...headers]))).toEqual({ kind: 'AUTO_REPLY' });
  });

  it('treats auto-generated mail without other signals as unknown', () => {
    expect(
      readInbound(
        message(['From: a@b.test', 'Auto-Submitted: auto-generated', 'Precedence: bulk']),
      ),
    ).toEqual({
      kind: 'UNKNOWN',
    });
  });
});

describe('incomplete reports', () => {
  it('a delivery report without its status part has no recipients and no original', () => {
    expect(
      readInbound(report('delivery-status', ['Content-Type: text/plain\r\n\r\nSorry\r\n'])),
    ).toEqual({
      kind: 'DSN',
      reportingMta: null,
      recipients: [],
      original: { schedulerId: null, messageIdHdr: null },
    });
  });

  it('a feedback report without a report part has no fields', () => {
    expect(
      readInbound(report('feedback-report', ['Content-Type: text/plain\r\n\r\nSpam\r\n'])),
    ).toMatchObject({
      kind: 'ARF',
      feedbackType: null,
      originalRcptTo: null,
      original: { schedulerId: null, messageIdHdr: null },
    });
  });

  it('ignores a malformed scheduler id in the returned headers', () => {
    const dsn = report('delivery-status', [
      'Content-Type: message/delivery-status\r\n\r\nFinal-Recipient: rfc822; a@b.test\r\nAction: failed\r\nStatus: 5.1.1\r\n',
      'Content-Type: text/rfc822-headers\r\n\r\nX-Scheduler-Message-ID: not-a-uuid\r\nMessage-ID: no-brackets\r\n',
    ]);

    expect(readInbound(dsn)).toMatchObject({ original: { schedulerId: null, messageIdHdr: null } });
  });

  it('a plain-text bounce without a recipient or returned headers still yields the status', () => {
    expect(
      readInbound(
        message(['Subject: Returned mail: see transcript'], 'The mailbox is gone (550 5.1.1).'),
      ),
    ).toMatchObject({
      kind: 'DSN',
      recipients: [{ recipient: null, status: '5.1.1', action: 'failed' }],
      original: { schedulerId: null, messageIdHdr: null },
    });
  });

  it('a bounce-like subject with only a temporary code is not a bounce', () => {
    expect(
      readInbound(message(['Subject: Delivery Status Notification (Delay)'], 'Retrying: 4.4.1')),
    ).toEqual({
      kind: 'UNKNOWN',
    });
  });
});

describe('feedback report fields', () => {
  it('accepts a bare address and refuses junk in Original-Rcpt-To', () => {
    expect(
      parseFeedbackReport('Feedback-Type: Abuse\r\nOriginal-Rcpt-To: sam@example.org\r\n'),
    ).toMatchObject({
      feedbackType: 'abuse',
      originalRcptTo: 'sam@example.org',
    });
    expect(parseFeedbackReport('Original-Rcpt-To: not an address\r\n').originalRcptTo).toBeNull();
    expect(parseFeedbackReport('').originalRcptTo).toBeNull();
  });
});
