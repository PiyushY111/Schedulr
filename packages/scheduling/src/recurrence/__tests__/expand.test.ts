import { describe, expect, it } from 'vitest';

import { fromIsoUtc, toIsoUtc } from '../../time/format';
import { parseZone } from '../../time/zone';
import { expandSeries, intervalWeeksOf, SERIES_LIMITS } from '../expand';

const NEW_YORK = parseZone('America/New_York');
const BERLIN = parseZone('Europe/Berlin');
const KOLKATA = parseZone('Asia/Kolkata');

const starts = (occurrences: readonly { start: number }[]) =>
  occurrences.map((occurrence) => toIsoUtc(occurrence.start));

describe('expandSeries', () => {
  it('keeps 10:00 New York time across the November DST change', () => {
    // Mon 26 Oct 2026, 10:00 EDT; US clocks go back on Sun 1 Nov.
    const series = expandSeries({
      start: fromIsoUtc('2026-10-26T14:00:00Z'),
      durationMin: 30,
      zone: NEW_YORK,
      freq: 'WEEKLY',
      count: 3,
    });

    expect(starts(series)).toEqual([
      '2026-10-26T14:00:00Z',
      '2026-11-02T15:00:00Z',
      '2026-11-09T15:00:00Z',
    ]);
    expect(series.map((occurrence) => occurrence.localDate)).toEqual([
      '2026-10-26',
      '2026-11-02',
      '2026-11-09',
    ]);
  });

  it('keeps 10:00 Berlin time across the October and March DST changes', () => {
    const autumn = expandSeries({
      start: fromIsoUtc('2026-10-19T08:00:00Z'),
      durationMin: 60,
      zone: BERLIN,
      freq: 'WEEKLY',
      count: 2,
    });
    const spring = expandSeries({
      start: fromIsoUtc('2027-03-22T09:00:00Z'),
      durationMin: 60,
      zone: BERLIN,
      freq: 'WEEKLY',
      count: 2,
    });

    expect(starts(autumn)).toEqual(['2026-10-19T08:00:00Z', '2026-10-26T09:00:00Z']);
    expect(starts(spring)).toEqual(['2027-03-22T09:00:00Z', '2027-03-29T08:00:00Z']);
  });

  it('keeps New York time across the March DST change', () => {
    const series = expandSeries({
      start: fromIsoUtc('2027-03-08T15:00:00Z'),
      durationMin: 30,
      zone: NEW_YORK,
      freq: 'WEEKLY',
      count: 2,
    });

    expect(starts(series)).toEqual(['2027-03-08T15:00:00Z', '2027-03-15T14:00:00Z']);
  });

  it('spaces a biweekly series two weeks apart, as many times as asked', () => {
    const series = expandSeries({
      start: fromIsoUtc('2026-10-05T04:30:00Z'),
      durationMin: 45,
      zone: KOLKATA,
      freq: 'BIWEEKLY',
      count: 6,
    });

    expect(series).toHaveLength(6);
    expect(series.map((occurrence) => occurrence.index)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(series.map((occurrence) => occurrence.localDate)).toEqual([
      '2026-10-05',
      '2026-10-19',
      '2026-11-02',
      '2026-11-16',
      '2026-11-30',
      '2026-12-14',
    ]);
  });

  it('is the same instant every week in a zone without DST', () => {
    const series = expandSeries({
      start: fromIsoUtc('2026-10-05T04:30:00Z'),
      durationMin: 30,
      zone: KOLKATA,
      freq: 'WEEKLY',
      count: 3,
    });

    expect(series.map((occurrence) => occurrence.end - occurrence.start)).toEqual([
      1_800_000, 1_800_000, 1_800_000,
    ]);
    expect(starts(series)).toEqual([
      '2026-10-05T04:30:00Z',
      '2026-10-12T04:30:00Z',
      '2026-10-19T04:30:00Z',
    ]);
    expect(series.every((occurrence) => !occurrence.shifted)).toBe(true);
  });

  it('moves a time inside the spring-forward gap to the transition, and flags it', () => {
    // Sundays at 02:30 New York time; 02:30 does not exist on Sun 14 Mar 2027.
    const series = expandSeries({
      start: fromIsoUtc('2027-03-07T07:30:00Z'),
      durationMin: 30,
      zone: NEW_YORK,
      freq: 'WEEKLY',
      count: 3,
    });

    expect(starts(series)).toEqual([
      '2027-03-07T07:30:00Z',
      '2027-03-14T07:00:00Z',
      '2027-03-21T06:30:00Z',
    ]);
    expect(series.map((occurrence) => occurrence.shifted)).toEqual([false, true, false]);
  });

  it('takes the earlier of a time that happens twice in the autumn', () => {
    // Sundays at 01:30 New York time; it happens twice on Sun 1 Nov 2026.
    const series = expandSeries({
      start: fromIsoUtc('2026-10-25T05:30:00Z'),
      durationMin: 30,
      zone: NEW_YORK,
      freq: 'WEEKLY',
      count: 2,
    });

    expect(starts(series)).toEqual(['2026-10-25T05:30:00Z', '2026-11-01T05:30:00Z']);
  });

  it('keeps the chosen start exactly as the first occurrence', () => {
    const start = fromIsoUtc('2026-11-01T06:30:00Z'); // the second 01:30 of 1 Nov in New York

    const [first] = expandSeries({
      start,
      durationMin: 30,
      zone: NEW_YORK,
      freq: 'WEEKLY',
      count: 2,
    });

    expect(first?.start).toBe(start);
  });

  it.each([1, 25, 2.5])('refuses a count of %s', (count) => {
    expect(() =>
      expandSeries({ start: 0, durationMin: 30, zone: KOLKATA, freq: 'WEEKLY', count }),
    ).toThrow(RangeError);
  });

  it('allows the documented count range', () => {
    expect(SERIES_LIMITS).toEqual({ minCount: 2, maxCount: 24 });
    expect(intervalWeeksOf('WEEKLY')).toBe(1);
    expect(intervalWeeksOf('BIWEEKLY')).toBe(2);
  });
});
