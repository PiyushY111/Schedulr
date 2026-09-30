import { describe, expect, it } from 'vitest';

import { toIsoUtc } from '../format';
import { localDayBounds, localRangeToUtc } from '../local-range';
import type { LocalDate } from '../types';
import { parseZone } from '../zone';

const d = (value: string) => value as LocalDate;
const NY = parseZone('America/New_York');
const HOUR_MS = 3_600_000;

describe('localDayBounds', () => {
  it.each([
    ['2026-03-08', 23],
    ['2026-11-01', 25],
    ['2026-10-05', 24],
  ])('New York %s lasts %i hours', (date, hours) => {
    const bounds = localDayBounds(d(date), NY);

    expect((bounds.end - bounds.start) / HOUR_MS).toBe(hours);
  });
});

describe('localRangeToUtc', () => {
  it('shortens a range that spans the spring-forward gap', () => {
    const range = localRangeToUtc(d('2026-03-08'), 60, 240, NY);

    expect(range && [toIsoUtc(range.start), toIsoUtc(range.end)]).toEqual([
      '2026-03-08T06:00:00Z',
      '2026-03-08T08:00:00Z',
    ]);
  });

  it('lengthens a range that spans the fall-back overlap', () => {
    const range = localRangeToUtc(d('2026-11-01'), 0, 180, NY);

    expect(range && [toIsoUtc(range.start), toIsoUtc(range.end)]).toEqual([
      '2026-11-01T04:00:00Z',
      '2026-11-01T08:00:00Z',
    ]);
  });

  it('is null when the whole range is inside the gap', () => {
    expect(localRangeToUtc(d('2026-03-08'), 135, 165, NY)).toBeNull();
  });

  it.each([
    ['America/New_York', ['2026-03-08', '2026-11-01']],
    ['Europe/London', ['2026-03-29', '2026-10-25']],
    ['Australia/Sydney', ['2026-10-04', '2026-04-05']],
    ['Asia/Kolkata', ['2026-03-08', '2026-11-01']],
  ])('09:00–17:00 is exactly 8 hours on the DST days of %s', (zone, dates) => {
    for (const date of dates) {
      const range = localRangeToUtc(d(date), 540, 1020, parseZone(zone));
      expect(range && (range.end - range.start) / HOUR_MS).toBe(8);
    }
  });
});
