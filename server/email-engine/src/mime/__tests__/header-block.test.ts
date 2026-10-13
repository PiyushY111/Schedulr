import { describe, expect, it } from 'vitest';

import { headerBlockOf } from '../header-block';

describe('headerBlockOf (Phase 10 M6 raw headers)', () => {
  it('keeps the header section only, never the body', () => {
    const raw = Buffer.from(
      'DKIM-Signature: v=1; a=rsa-sha256;\r\n b=abc\r\nSubject: Hi\r\n\r\nSecret body text\r\n',
    );

    const headers = headerBlockOf(raw);

    expect(headers).toBe('DKIM-Signature: v=1; a=rsa-sha256;\r\n b=abc\r\nSubject: Hi');
    expect(headers).not.toContain('Secret body');
  });

  it('accepts bare LF line ends', () => {
    expect(headerBlockOf(Buffer.from('Subject: Hi\n\nbody'))).toBe('Subject: Hi');
  });

  it('caps very long header sections', () => {
    const long = `X-Long: ${'a'.repeat(100_000)}\r\n\r\nbody`;

    expect(headerBlockOf(Buffer.from(long)).length).toBeLessThanOrEqual(64 * 1024);
  });
});
