import { describe, expect, it } from 'vitest';

import { safeNext } from '../safe-next.ts';

describe('safeNext', () => {
  it.each(['/app', '/app/settings', '/app/settings?tab=security', '/app#x'])('keeps %s', (next) => {
    expect(safeNext(next)).toBe(next);
  });

  it.each([
    null,
    '',
    'https://evil.com',
    '//evil.com',
    '/auth',
    '/\\evil.com',
    '/application',
    '/app//x',
  ])('replaces %j with /app', (next) => {
    expect(safeNext(next)).toBe('/app');
  });
});
