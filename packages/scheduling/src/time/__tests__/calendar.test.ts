import { describe, expect, it } from 'vitest';

import {
  addDays,
  daysBetween,
  eachLocalDate,
  localDateOf,
  parseLocalDate,
  startOfLocalWeek,
  weekdayOf,
} from '../calendar';
import { InvalidDateError } from '../errors';
import { fromIsoUtc, toIsoUtc } from '../format';
import { parseZone } from '../zone';

const SYDNEY = parseZone('Australia/Sydney');

describe('parseLocalDate', () => {
  it('accepts a real date', () => {
    expect(parseLocalDate('2026-02-28')).toBe('2026-02-28');
  });

  it.each(['2026-02-30', '2026-2-3', '2026-13-01', 'tomorrow'])('rejects %s', (value) => {
    expect(() => parseLocalDate(value)).toThrow(InvalidDateError);
  });
});

describe('local date arithmetic', () => {
  it('adds days across months and years', () => {
    expect(addDays(parseLocalDate('2026-12-31'), 1)).toBe('2027-01-01');
    expect(addDays(parseLocalDate('2026-03-01'), -1)).toBe('2026-02-28');
  });

  it('counts the days between two dates', () => {
    expect(daysBetween(parseLocalDate('2026-10-05'), parseLocalDate('2026-11-19'))).toBe(45);
    expect(daysBetween(parseLocalDate('2026-03-01'), parseLocalDate('2026-02-28'))).toBe(-1);
    expect(daysBetween(parseLocalDate('2026-10-05'), parseLocalDate('2026-10-05'))).toBe(0);
  });

  it('numbers weekdays ISO style', () => {
    expect(weekdayOf(parseLocalDate('2026-10-05'))).toBe(1);
    expect(weekdayOf(parseLocalDate('2026-10-11'))).toBe(7);
  });

  it.each([
    [1, '2026-10-05'],
    [7, '2026-10-04'],
  ] as const)('starts the week on weekday %i', (weekStart, expected) => {
    expect(startOfLocalWeek(parseLocalDate('2026-10-08'), weekStart)).toBe(expected);
    expect(startOfLocalWeek(parseLocalDate(expected), weekStart)).toBe(expected);
  });

  it('gives the local date of an instant', () => {
    expect(localDateOf(fromIsoUtc('2026-10-04T14:00:00Z'), SYDNEY)).toBe('2026-10-05');
  });
});

describe('eachLocalDate', () => {
  it('returns both Sydney dates for a range across UTC midnight', () => {
    const range = {
      start: fromIsoUtc('2026-10-05T10:00:00Z'),
      end: fromIsoUtc('2026-10-05T16:00:00Z'),
    };

    expect(eachLocalDate(range, SYDNEY)).toEqual(['2026-10-05', '2026-10-06']);
  });

  it('treats the end as exclusive and an empty range as no dates', () => {
    const midnight = fromIsoUtc('2026-10-05T13:00:00Z'); // 00:00 in Sydney (AEDT)

    expect(eachLocalDate({ start: midnight - 1, end: midnight }, SYDNEY)).toEqual(['2026-10-05']);
    expect(eachLocalDate({ start: midnight, end: midnight }, SYDNEY)).toEqual([]);
  });
});

describe('ISO boundary helpers', () => {
  it('writes UTC with Z and without milliseconds', () => {
    expect(toIsoUtc(fromIsoUtc('2026-10-05T13:00:00.250Z'))).toBe('2026-10-05T13:00:00Z');
  });

  it('accepts offsets', () => {
    expect(toIsoUtc(fromIsoUtc('2026-10-05T18:30:00+05:30'))).toBe('2026-10-05T13:00:00Z');
  });

  it.each([
    '2026-10-05T13:00:00',
    '2026-10-05',
    '2026-10-05 13:00:00Z',
    '2026-02-30T00:00:00Z',
    'nope',
  ])('rejects %s', (value) => {
    expect(() => fromIsoUtc(value)).toThrow(InvalidDateError);
  });
});
