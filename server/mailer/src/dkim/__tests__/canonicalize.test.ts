import { describe, expect, it } from 'vitest';

import { relaxedBody, relaxedHeader, selectSignedHeaders, splitMessage } from '../canonicalize';

describe('relaxed canonicalization (RFC 6376 §3.4.5 example)', () => {
  it('headers: lower-case name, unfold, collapse whitespace, trim', () => {
    expect(relaxedHeader('A: X')).toBe('a:X');
    expect(relaxedHeader('B : Y\t\r\n\tZ  ')).toBe('b:Y Z');
  });

  it('body: collapse whitespace, drop trailing whitespace and empty lines', () => {
    expect(relaxedBody(' C \r\nD \t E\r\n\r\n\r\n')).toBe(' C\r\nD E\r\n');
    expect(relaxedBody('')).toBe('');
    expect(relaxedBody('\r\n\r\n')).toBe('');
    expect(relaxedBody('no newline')).toBe('no newline\r\n');
  });
});

describe('header selection', () => {
  const { headers, body } = splitMessage(
    'From: a@x\r\nTo: b@y\r\nSubject: one\r\n two\r\nFrom: c@z\r\n\r\nBody\r\n',
  );

  it('splits header fields (folding kept) from the body', () => {
    expect(headers.map((field) => field.name)).toEqual(['from', 'to', 'subject', 'from']);
    expect(headers[2]?.raw).toBe('Subject: one\r\n two');
    expect(body).toBe('Body\r\n');
  });

  it('picks bottom-up; extra and absent names select nothing (oversigning)', () => {
    const picked = selectSignedHeaders(headers, ['from', 'from', 'from', 'reply-to', 'to']);

    expect(picked.map((field) => field.raw)).toEqual(['From: c@z', 'From: a@x', 'To: b@y']);
  });

  it('a message without a body', () => {
    expect(splitMessage('From: a@x').body).toBe('');
  });
});
