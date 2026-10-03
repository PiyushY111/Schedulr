import { describe, expect, it } from 'vitest';

import { nextRetry, retryDelay, RETRY_DELAYS_MS } from '../retry-schedule';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const mid = () => 0.5;

describe('retry schedule', () => {
  it.each([
    [1, 5 * MINUTE],
    [2, 15 * MINUTE],
    [3, 30 * MINUTE],
    [4, HOUR],
    [5, 2 * HOUR],
    [6, 4 * HOUR],
    [7, 8 * HOUR],
    [12, 8 * HOUR],
  ])('failure %i waits %i ms (no jitter)', (failures, delay) => {
    expect(retryDelay(failures, mid)).toBe(delay);
  });

  it('jitters by at most ±10%', () => {
    expect(retryDelay(1, () => 0)).toBe(0.9 * 5 * MINUTE);
    expect(retryDelay(1, () => 1)).toBe(1.1 * 5 * MINUTE);
    for (let i = 0; i < 100; i += 1) {
      const delay = retryDelay(4);
      expect(delay).toBeGreaterThanOrEqual(0.9 * HOUR);
      expect(delay).toBeLessThanOrEqual(1.1 * HOUR);
    }
  });

  it('retries inside the 72 h window, expires beyond it', () => {
    const first = 0;

    expect(
      nextRetry({
        failures: 1,
        firstAttemptAt: first,
        now: first,
        category: 'TRANSACTIONAL',
        random: mid,
      }),
    ).toEqual({
      retryAt: 5 * MINUTE,
    });
    expect(
      nextRetry({
        failures: 9,
        firstAttemptAt: first,
        now: 64 * HOUR,
        category: 'TRANSACTIONAL',
        random: mid,
      }),
    ).toEqual({ retryAt: 72 * HOUR });
    expect(
      nextRetry({
        failures: 9,
        firstAttemptAt: first,
        now: 65 * HOUR,
        category: 'REMINDER',
        random: mid,
      }),
    ).toEqual({ expired: true });
  });

  it('gives account mail a 2 h window', () => {
    expect(
      nextRetry({ failures: 4, firstAttemptAt: 0, now: HOUR, category: 'ACCOUNT', random: mid }),
    ).toEqual({
      retryAt: 2 * HOUR,
    });
    expect(
      nextRetry({ failures: 5, firstAttemptAt: 0, now: HOUR, category: 'ACCOUNT', random: mid }),
    ).toEqual({
      expired: true,
    });
  });

  it('has seven steps', () => {
    expect(RETRY_DELAYS_MS).toHaveLength(7);
  });
});
