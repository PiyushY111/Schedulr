import { describe, expect, it } from 'vitest';

import { DEFAULT_WARMUP_SCHEDULE } from '@scheduler/shared';

import { admitWarmup, isStaleReminder, NON_TRANSACTIONAL_SHARE } from '../admit';
import { capForDay, deferUntil, warmupDay } from '../schedule';

const at = (iso: string) => Date.parse(iso);

describe('warmupDay', () => {
  it('counts UTC calendar days from the start (day 1), across a month boundary', () => {
    const start = at('2026-10-30T22:00:00Z');

    expect(warmupDay(start, at('2026-10-30T23:59:00Z'))).toBe(1);
    expect(warmupDay(start, at('2026-10-31T00:01:00Z'))).toBe(2);
    expect(warmupDay(start, at('2026-11-01T12:00:00Z'))).toBe(3);
    expect(warmupDay(start, at('2026-11-27T12:00:00Z'))).toBe(29);
  });

  it('is day 1 before the start, and null without one', () => {
    expect(warmupDay(at('2026-11-02T00:00:00Z'), at('2026-11-01T00:00:00Z'))).toBe(1);
    expect(warmupDay(null, at('2026-11-01T00:00:00Z'))).toBe(null);
  });
});

describe('capForDay', () => {
  it('follows the steps and is unlimited from day 28', () => {
    const caps = [1, 2, 3, 4, 5, 6, 9, 10, 13, 14, 20, 21, 27, 28, 60].map((day) =>
      capForDay(DEFAULT_WARMUP_SCHEDULE, day),
    );

    expect(caps).toEqual([
      50,
      100,
      200,
      200,
      400,
      400,
      800,
      1500,
      1500,
      3000,
      3000,
      6000,
      6000,
      null,
      null,
    ]);
  });
});

describe('deferUntil', () => {
  it('is 00:05 UTC the next day', () => {
    expect(deferUntil(at('2026-10-31T18:00:00Z'))).toBe(at('2026-11-01T00:05:00Z'));
  });
});

describe('admitWarmup', () => {
  const now = at('2026-10-13T10:00:00Z');
  const base = { cap: 50, now };

  it('defers a digest once the non-transactional share (80 %) is used', () => {
    expect(NON_TRANSACTIONAL_SHARE).toBe(0.8);
    expect(admitWarmup({ ...base, category: 'DIGEST', sentToday: 39 })).toEqual({ admit: true });
    expect(admitWarmup({ ...base, category: 'DIGEST', sentToday: 40 })).toEqual({
      admit: false,
      reason: 'warmup_reserve',
      until: at('2026-10-14T00:05:00Z'),
    });
  });

  it('still admits a confirmation inside the 20 % reserve, until the cap', () => {
    expect(admitWarmup({ ...base, category: 'TRANSACTIONAL', sentToday: 45 })).toEqual({
      admit: true,
    });
    expect(admitWarmup({ ...base, category: 'TRANSACTIONAL', sentToday: 50 })).toMatchObject({
      admit: false,
      reason: 'warmup_cap',
    });
  });

  it('never defers account mail, alerts or test sends', () => {
    for (const category of ['ACCOUNT', 'ALERT', 'TEST'] as const) {
      expect(admitWarmup({ ...base, category, sentToday: 10_000 })).toEqual({ admit: true });
    }
  });

  it('admits everything when there is no cap (warm-up over)', () => {
    expect(admitWarmup({ cap: null, now, category: 'DIGEST', sentToday: 10_000 })).toEqual({
      admit: true,
    });
  });
});

describe('isStaleReminder', () => {
  const now = at('2026-10-13T10:00:00Z');

  it('is a reminder whose meeting already started', () => {
    expect(isStaleReminder({ templateKey: 'booking.reminder', bookingStartAt: now - 1, now })).toBe(
      true,
    );
    expect(
      isStaleReminder({ templateKey: 'booking.reminder', bookingStartAt: now + 60_000, now }),
    ).toBe(false);
    expect(
      isStaleReminder({ templateKey: 'booking.follow-up', bookingStartAt: now - 1, now }),
    ).toBe(false);
    expect(isStaleReminder({ templateKey: 'booking.reminder', bookingStartAt: null, now })).toBe(
      false,
    );
  });
});
