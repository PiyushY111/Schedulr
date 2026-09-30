import fc from 'fast-check';

import type { Interval } from '../interval';

/** Intervals inside `bounds` (possibly empty), shared by the interval and engine property tests. */
export const fcInterval = (bounds: Interval): fc.Arbitrary<Interval> =>
  fc
    .tuple(
      fc.integer({ min: bounds.start, max: bounds.end }),
      fc.integer({ min: bounds.start, max: bounds.end }),
    )
    .map(([a, b]) => ({ start: Math.min(a, b), end: Math.max(a, b) }));

export const fcIntervalList = (bounds: Interval, maxLength = 8): fc.Arbitrary<Interval[]> =>
  fc.array(fcInterval(bounds), { maxLength });
