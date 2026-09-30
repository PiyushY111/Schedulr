import { describe, expect, it } from 'vitest';

import { fixedClock, systemClock } from '../clock';

describe('clock', () => {
  it('the system clock reads the current time', () => {
    const before = Date.now();

    const now = systemClock.now();

    expect(now).toBeGreaterThanOrEqual(before);
    expect(now).toBeLessThanOrEqual(Date.now());
  });

  it('a fixed clock always returns its instant', () => {
    const clock = fixedClock(1_790_000_000_000);

    expect([clock.now(), clock.now()]).toEqual([1_790_000_000_000, 1_790_000_000_000]);
  });
});
