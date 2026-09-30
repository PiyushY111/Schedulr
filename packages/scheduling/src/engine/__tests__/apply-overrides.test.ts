import { describe, expect, it } from 'vitest';

import { clamp } from '../../intervals';
import { applyOverrides } from '../stages/apply-overrides';
import { expandWorkingHours } from '../stages/expand-working-hours';

import { date, isoSpans, NY, span, WEEKDAYS_9_TO_5 } from './helpers';

const WEEK = span('2026-10-05T04:00:00Z', '2026-10-12T04:00:00Z');
const base = clamp(expandWorkingHours(WEEKDAYS_9_TO_5, NY, WEEK), WEEK);

describe('applyOverrides', () => {
  it('without overrides returns the weekly hours as they are', () => {
    expect(applyOverrides(base, [], NY)).toEqual(base);
  });

  it('an unavailable Wednesday removes only Wednesday', () => {
    const result = applyOverrides(
      base,
      [{ date: date('2026-10-07'), unavailable: true, ranges: [] }],
      NY,
    );

    expect(isoSpans(result).map(([start]) => start.slice(0, 10))).toEqual([
      '2026-10-05',
      '2026-10-06',
      '2026-10-08',
      '2026-10-09',
    ]);
  });

  it('custom hours on a Saturday add availability', () => {
    const result = applyOverrides(
      base,
      [
        {
          date: date('2026-10-10'),
          unavailable: false,
          ranges: [{ startMinute: 600, endMinute: 720 }],
        },
      ],
      NY,
    );

    expect(isoSpans(result)).toContainEqual(['2026-10-10T14:00:00Z', '2026-10-10T16:00:00Z']);
    expect(result).toHaveLength(6);
  });

  it('custom hours replace the weekly hours of that date', () => {
    const result = applyOverrides(
      base,
      [
        {
          date: date('2026-10-06'),
          unavailable: false,
          ranges: [
            { startMinute: 480, endMinute: 540 },
            { startMinute: 1080, endMinute: 1140 },
          ],
        },
      ],
      NY,
    );

    expect(isoSpans(result).filter(([start]) => start.startsWith('2026-10-06'))).toEqual([
      ['2026-10-06T12:00:00Z', '2026-10-06T13:00:00Z'],
      ['2026-10-06T22:00:00Z', '2026-10-06T23:00:00Z'],
    ]);
  });

  it('ignores ranges on an unavailable date and treats empty custom hours as unavailable', () => {
    const result = applyOverrides(
      base,
      [
        {
          date: date('2026-10-05'),
          unavailable: true,
          ranges: [{ startMinute: 600, endMinute: 660 }],
        },
        { date: date('2026-10-06'), unavailable: false, ranges: [] },
      ],
      NY,
    );

    expect(result).toHaveLength(3);
  });
});
