import { describe, expect, it } from 'vitest';

import { addDays, daysBetween, isoWeekday, todayIn } from '../calendar-date';

describe('todayIn', () => {
  it('reads the date on the wall clock of the zone', () => {
    const now = new Date('2026-09-29T12:00:00Z');

    expect(todayIn('UTC', now)).toBe('2026-09-29');
    expect(todayIn('Pacific/Kiritimati', now)).toBe('2026-09-30');
    expect(todayIn('Pacific/Pago_Pago', now)).toBe('2026-09-29');
  });
});

describe('addDays / daysBetween', () => {
  it.each([
    ['2026-09-29', 1, '2026-09-30'],
    ['2026-12-31', 1, '2027-01-01'],
    ['2028-02-28', 1, '2028-02-29'],
    ['2026-03-01', -1, '2026-02-28'],
    ['2026-10-25', 7, '2026-11-01'],
  ])('%s + %i → %s', (date, days, expected) => {
    expect(addDays(date, days)).toBe(expected);
    expect(daysBetween(date, expected)).toBe(days);
  });
});

describe('isoWeekday', () => {
  it.each([
    ['2026-09-28', 1],
    ['2026-10-03', 6],
    ['2026-10-04', 7],
  ])('%s → %i', (date, weekday) => {
    expect(isoWeekday(date)).toBe(weekday);
  });
});
