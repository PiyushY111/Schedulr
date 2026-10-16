import { describe, expect, it } from 'vitest';

import { redactPathTokens } from '../redact-path';

const TOKEN = 'RmDbmHw9KOlPgZWd_K6xwS4fjS8qksNjareik4SzQH0';

describe('redactPathTokens', () => {
  it.each([
    [`/api/v1/public/manage/${TOKEN}`, '/api/v1/public/manage/[redacted]'],
    [`/api/v1/public/manage/${TOKEN}/reschedule`, '/api/v1/public/manage/[redacted]/reschedule'],
    [`/api/v1/public/links/${TOKEN}/slots`, '/api/v1/public/links/[redacted]/slots'],
    [`/api/v1/public/q/${TOKEN}`, '/api/v1/public/q/[redacted]'],
    [`/api/v1/public/feedback/${TOKEN}`, '/api/v1/public/feedback/[redacted]'],
    [
      `/api/v1/public/reschedule-requests/${TOKEN}`,
      '/api/v1/public/reschedule-requests/[redacted]',
    ],
    [`/api/v1/email/unsubscribe/${TOKEN}`, '/api/v1/email/unsubscribe/[redacted]'],
    [`/api/v1/email/t/o/${TOKEN}.gif`, '/api/v1/email/t/o/[redacted]'],
    [`/api/v1/email/t/c/${TOKEN}`, '/api/v1/email/t/c/[redacted]'],
  ])('hides the capability token in %s', (url, expected) => {
    expect(redactPathTokens(url)).toBe(expected);
  });

  it('hides both the poll token and a voter’s edit token', () => {
    expect(redactPathTokens(`/api/v1/public/polls/${TOKEN}/votes/${TOKEN}`)).toBe(
      '/api/v1/public/polls/[redacted]/votes/[redacted]',
    );
  });

  it('keeps owner routes, whose ids are not secrets, readable', () => {
    const url = '/api/v1/polls/2b0b6f5e-3f7c-4c55-9a59-6c8d1f5ad111/finalize';

    expect(redactPathTokens(url)).toBe(url);
  });

  it('leaves paths without tokens alone', () => {
    expect(redactPathTokens('/api/v1/public/alice/intro/slots')).toBe(
      '/api/v1/public/alice/intro/slots',
    );
  });
});
