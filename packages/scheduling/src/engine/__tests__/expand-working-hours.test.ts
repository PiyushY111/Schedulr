import { describe, expect, it } from 'vitest';

import { clamp } from '../../intervals';
import { expandWorkingHours } from '../stages/expand-working-hours';

import { isoSpans, NY, span, SYDNEY, WEEKDAYS_9_TO_5 } from './helpers';

describe('expandWorkingHours', () => {
  it('turns Mon–Fri 09–17 in New York into five 8-hour intervals from 13:00Z', () => {
    const week = span('2026-10-05T04:00:00Z', '2026-10-12T04:00:00Z');

    const hours = clamp(expandWorkingHours(WEEKDAYS_9_TO_5, NY, week), week);

    expect(isoSpans(hours)).toEqual(
      ['05', '06', '07', '08', '09'].map((day) => [
        `2026-10-${day}T13:00:00Z`,
        `2026-10-${day}T21:00:00Z`,
      ]),
    );
  });

  it('expands a day either side of the range so zones ahead of UTC are caught', () => {
    // Monday 09:00 in Sydney (AEDT, +11) is Sunday 22:00 UTC.
    const hours = expandWorkingHours(
      [{ weekday: 1, startMinute: 540, endMinute: 1020 }],
      SYDNEY,
      span('2026-10-04T00:00:00Z', '2026-10-05T00:00:00Z'),
    );

    expect(isoSpans(hours)).toContainEqual(['2026-10-04T22:00:00Z', '2026-10-05T06:00:00Z']);
  });

  it('keeps two ranges on the same weekday apart', () => {
    const monday = span('2026-10-05T04:00:00Z', '2026-10-06T04:00:00Z');
    const rules = [
      { weekday: 1, startMinute: 540, endMinute: 720 },
      { weekday: 1, startMinute: 780, endMinute: 1020 },
    ] as const;

    expect(isoSpans(clamp(expandWorkingHours(rules, NY, monday), monday))).toEqual([
      ['2026-10-05T13:00:00Z', '2026-10-05T16:00:00Z'],
      ['2026-10-05T17:00:00Z', '2026-10-05T21:00:00Z'],
    ]);
  });

  it('follows the wall clock across the spring-forward week', () => {
    const hours = expandWorkingHours(
      [{ weekday: 1, startMinute: 540, endMinute: 1020 }],
      NY,
      span('2026-03-02T05:00:00Z', '2026-03-16T04:00:00Z'),
    );

    expect(isoSpans(hours).map(([start]) => start)).toEqual([
      '2026-03-02T14:00:00Z',
      '2026-03-09T13:00:00Z',
      '2026-03-16T13:00:00Z',
    ]);
  });

  it('returns nothing without rules', () => {
    expect(
      expandWorkingHours([], NY, span('2026-10-05T00:00:00Z', '2026-10-06T00:00:00Z')),
    ).toEqual([]);
  });
});
