import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { parseHeaderBlock, parseMime, walkParts } from '../mime-parts';

const fixture = (name: string) =>
  readFileSync(new URL(`../__fixtures__/${name}`, import.meta.url), 'latin1');

describe('mime parts', () => {
  it('splits a multipart/report into its three parts', () => {
    const root = parseMime(fixture('postfix-dsn.eml'));

    expect(root.contentType).toBe('multipart/report');
    expect(root.params.get('report-type')).toBe('delivery-status');
    expect(root.parts.map((part) => part.contentType)).toEqual([
      'text/plain',
      'message/delivery-status',
      'text/rfc822-headers',
    ]);
    expect(root.parts[1]?.body).toContain('Action: failed');
  });

  it('unfolds header lines and keeps the first of repeated fields', () => {
    const headers = parseHeaderBlock('Subject: one\r\n  two\r\nX-A: 1\r\nX-A: 2\r\nbroken line');

    expect(headers.get('subject')).toBe('one two');
    expect(headers.get('x-a')).toBe('1');
  });

  it('decodes base64 and quoted-printable parts, and nested multiparts', () => {
    const raw = [
      'Content-Type: multipart/mixed; boundary=outer',
      '',
      '--outer',
      'Content-Type: multipart/report; report-type=delivery-status; boundary="inner"',
      '',
      '--inner',
      'Content-Type: text/plain',
      'Content-Transfer-Encoding: quoted-printable',
      '',
      'caf=C3=A9 soft=',
      'break',
      '--inner',
      'Content-Type: message/delivery-status',
      'Content-Transfer-Encoding: base64',
      '',
      Buffer.from('Action: failed\r\n').toString('base64'),
      '--inner--',
      '--outer--',
    ].join('\r\n');

    const parts = [...walkParts(parseMime(raw))];

    expect(parts.map((part) => part.contentType)).toEqual([
      'multipart/mixed',
      'multipart/report',
      'text/plain',
      'message/delivery-status',
    ]);
    expect(parts[2]?.body).toBe('cafÃ© softbreak');
    expect(parts[3]?.body).toBe('Action: failed\r\n');
  });

  it('treats a message without a body or content type as text', () => {
    expect(parseMime('Subject: x')).toMatchObject({ contentType: 'text/plain', body: '' });
  });
});
