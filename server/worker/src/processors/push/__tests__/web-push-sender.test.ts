import { describe, expect, it } from 'vitest';

import { retryAfterMs } from '../web-push-sender';

const NOW = Date.UTC(2026, 9, 6, 12);

describe('retryAfterMs (Retry-After of a push service)', () => {
  it('reads delay-seconds', () => {
    expect(retryAfterMs('120', NOW)).toBe(120_000);
  });

  it('reads an HTTP date', () => {
    expect(retryAfterMs('Tue, 06 Oct 2026 12:05:00 GMT', NOW)).toBe(300_000);
  });

  it('ignores missing, past or unreadable values', () => {
    expect(retryAfterMs(undefined, NOW)).toBeUndefined();
    expect(retryAfterMs('soon', NOW)).toBeUndefined();
    expect(retryAfterMs('Tue, 06 Oct 2026 11:00:00 GMT', NOW)).toBeUndefined();
  });
});
