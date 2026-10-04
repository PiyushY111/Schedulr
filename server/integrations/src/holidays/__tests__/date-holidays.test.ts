import { describe, expect, it } from 'vitest';

import { createDateHolidaysProvider } from '../date-holidays';

const provider = createDateHolidaysProvider();

describe('date-holidays provider', () => {
  it('lists fixed Indian public holidays for 2027 as calendar dates', () => {
    const holidays = provider.list('IN', 2027);

    expect(holidays).toContainEqual({
      key: '2027-01-26:republic-day',
      date: '2027-01-26',
      name: 'Republic Day',
      type: 'public',
    });
    expect(holidays.map((h) => h.date)).toEqual(
      expect.arrayContaining(['2027-08-15', '2027-10-02']),
    );
  });

  it('lists US Independence Day 2027 and only public holidays by default', () => {
    const holidays = provider.list('us', 2027);

    expect(holidays.map((h) => h.date)).toContain('2027-07-04');
    expect(holidays.every((h) => h.type === 'public')).toBe(true);
  });

  it('can include bank holidays', () => {
    const all = provider.list('GB', 2027, { includeBank: true });
    const publicOnly = provider.list('GB', 2027);

    expect(all.length).toBeGreaterThanOrEqual(publicOnly.length);
  });

  it('returns sorted, unique dates with keys that are stable across calls', () => {
    const first = provider.list('US', 2027);
    const second = provider.list('US', 2027);
    const dates = first.map((h) => h.date);

    expect(first).toEqual(second);
    expect(dates).toEqual([...dates].sort());
    expect(new Set(dates).size).toBe(dates.length);
  });

  it('is empty for an unknown or malformed country', () => {
    expect(provider.list('ZZ', 2027)).toEqual([]);
    expect(provider.list('IND', 2027)).toEqual([]);
  });

  it('lists countries with ISO codes and English names', () => {
    const countries = provider.countries();

    expect(countries).toContainEqual({ code: 'IN', name: 'India' });
    expect(countries.every((c) => /^[A-Z]{2}$/.test(c.code))).toBe(true);
  });
});
