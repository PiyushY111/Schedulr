import { describe, expect, it } from 'vitest';

import { cancelBlockedBy, rescheduleBlockedBy } from '../policy';

const HOUR = 3_600_000;
const NOW = 1_000 * HOUR;
const booking = { status: 'CONFIRMED', start: NOW + 48 * HOUR, rescheduleCount: 0 };
const open = { rescheduleMinNoticeMin: null, cancelMinNoticeMin: null, maxReschedules: null };

describe('reschedule and cancel policy', () => {
  it('allows changes to an active future booking by default', () => {
    expect(rescheduleBlockedBy(booking, open, NOW)).toBeNull();
    expect(cancelBlockedBy(booking, open, NOW)).toBeNull();
  });

  it.each([
    ['a cancelled booking', { ...booking, status: 'CANCELLED' }, open, 'not_active'],
    ['a started meeting', { ...booking, start: NOW }, open, 'started'],
    ['inside the notice', booking, { ...open, rescheduleMinNoticeMin: 49 * 60 }, 'notice'],
    [
      'too many reschedules',
      { ...booking, rescheduleCount: 2 },
      { ...open, maxReschedules: 2 },
      'max_reschedules',
    ],
  ])('blocks rescheduling %s', (_name, b, settings, rule) => {
    expect(rescheduleBlockedBy(b, settings, NOW)).toBe(rule);
  });

  it('checks the cancel notice separately from the reschedule notice', () => {
    const settings = { ...open, rescheduleMinNoticeMin: 72 * 60, cancelMinNoticeMin: 24 * 60 };

    expect(rescheduleBlockedBy(booking, settings, NOW)).toBe('notice');
    expect(cancelBlockedBy(booking, settings, NOW)).toBeNull();
    expect(cancelBlockedBy({ ...booking, start: NOW + 23 * HOUR }, settings, NOW)).toBe('notice');
  });

  it('ignores the reschedule count for cancelling', () => {
    expect(
      cancelBlockedBy({ ...booking, rescheduleCount: 9 }, { ...open, maxReschedules: 1 }, NOW),
    ).toBeNull();
  });
});

describe('policy boundaries (Phase 8 M4)', () => {
  const MINUTE = 60_000;
  const notice = { ...open, rescheduleMinNoticeMin: 24 * 60, cancelMinNoticeMin: 24 * 60 };
  const at = (msBeforeStart: number) => booking.start - msBeforeStart;

  it('allows a change exactly at the notice minute', () => {
    expect(rescheduleBlockedBy(booking, notice, at(24 * HOUR))).toBeNull();
    expect(cancelBlockedBy(booking, notice, at(24 * HOUR))).toBeNull();
  });

  it('blocks it one millisecond inside the notice', () => {
    expect(rescheduleBlockedBy(booking, notice, at(24 * HOUR - 1))).toBe('notice');
    expect(cancelBlockedBy(booking, notice, at(24 * HOUR - 1))).toBe('notice');
  });

  it('treats the start instant itself as started, and one millisecond before as not', () => {
    expect(rescheduleBlockedBy(booking, open, booking.start)).toBe('started');
    expect(rescheduleBlockedBy(booking, open, booking.start - 1)).toBeNull();
  });

  it('allows the last permitted reschedule and blocks the next', () => {
    const max = { ...open, maxReschedules: 2 };

    expect(rescheduleBlockedBy({ ...booking, rescheduleCount: 1 }, max, NOW)).toBeNull();
    expect(rescheduleBlockedBy({ ...booking, rescheduleCount: 2 }, max, NOW)).toBe(
      'max_reschedules',
    );
  });

  it('treats a zero-minute notice as no notice', () => {
    const zero = { ...open, rescheduleMinNoticeMin: 0 };

    expect(rescheduleBlockedBy(booking, zero, booking.start - MINUTE)).toBeNull();
  });
});
