import { describe, expect, it } from 'vitest';

import { fromIsoDate, toIsoDate } from '../iso-date';

describe('@db.Date helpers', () => {
  it('reads a YYYY-MM-DD string as UTC midnight', () => {
    expect(fromIsoDate('2026-12-25').toISOString()).toBe('2026-12-25T00:00:00.000Z');
  });

  it('writes the UTC calendar date, never the local one', () => {
    expect(toIsoDate(new Date('2026-12-25T00:00:00.000Z'))).toBe('2026-12-25');
    expect(toIsoDate(new Date('2026-12-25T23:30:00.000Z'))).toBe('2026-12-25');
  });

  it('round-trips every day of a leap year', () => {
    for (let day = 0; day < 366; day += 1) {
      const iso = toIsoDate(new Date(Date.UTC(2028, 0, 1 + day)));
      expect(toIsoDate(fromIsoDate(iso))).toBe(iso);
    }
  });

  it.each(['2026-02-30', '2026-13-01', '26-01-01', '2026-1-1', ''])('rejects %j', (value) => {
    expect(() => fromIsoDate(value)).toThrow(/YYYY-MM-DD/);
  });
});
