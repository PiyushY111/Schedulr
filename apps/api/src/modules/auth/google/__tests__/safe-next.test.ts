import { describe, expect, it } from 'vitest';

import { safeNext } from '../safe-next';

describe('safeNext', () => {
  it.each(['/app', '/app/settings', '/app?x=1', '/app#top', '/app/event-types/123'])(
    'keeps %s',
    (next) => {
      expect(safeNext(next)).toBe(next);
    },
  );

  it.each([
    undefined,
    '',
    'https://evil.com',
    '//evil.com',
    '/\\evil.com',
    '/app\\..\\x',
    '/application',
    '/app//evil.com',
    'javascript:alert(1)',
    `/app/${'x'.repeat(600)}`,
  ])('replaces %j with /app', (next) => {
    expect(safeNext(next)).toBe('/app');
  });
});
