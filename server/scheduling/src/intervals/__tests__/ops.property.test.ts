import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { Interval } from '../interval';
import { intersect, merge, normalize, subtract, totalDuration } from '../ops';

import { fcIntervalList } from './arbitraries';

const BOUNDS: Interval = { start: 0, end: 1000 };
const lists = fcIntervalList(BOUNDS);
const RUNS = { numRuns: 500 };

const covers = (items: readonly Interval[], point: number) =>
  items.some((i) => i.start <= point && point < i.end);

const isNormalized = (items: readonly Interval[]) =>
  items.every((i, index) => {
    const next = items[index + 1];
    return i.start < i.end && (next === undefined || i.end < next.start);
  });

describe('interval algebra laws', () => {
  it('normalize is idempotent and yields sorted, disjoint, non-touching, non-empty intervals', () => {
    fc.assert(
      fc.property(lists, (a) => {
        const once = normalize(a);
        expect(normalize(once)).toEqual(once);
        expect(isNormalized(once)).toBe(true);
      }),
      RUNS,
    );
  });

  it('every op returns normalized output', () => {
    fc.assert(
      fc.property(lists, lists, (a, b) => {
        for (const result of [merge(a, b), subtract(a, b), intersect(a, b)]) {
          expect(isNormalized(result)).toBe(true);
        }
      }),
      RUNS,
    );
  });

  it('merging never covers more than the two lists together', () => {
    fc.assert(
      fc.property(lists, lists, (a, b) => {
        expect(totalDuration(merge(a, b))).toBeLessThanOrEqual(totalDuration(a) + totalDuration(b));
      }),
      RUNS,
    );
  });

  it('what is subtracted no longer meets the removal', () => {
    fc.assert(
      fc.property(lists, lists, (a, b) => {
        expect(intersect(subtract(a, b), b)).toEqual([]);
      }),
      RUNS,
    );
  });

  it('a − b and a ∩ b put back together give a', () => {
    fc.assert(
      fc.property(lists, lists, (a, b) => {
        expect(merge(subtract(a, b), intersect(a, b))).toEqual(normalize(a));
      }),
      RUNS,
    );
  });

  it('intersect is commutative; merge is commutative and associative', () => {
    fc.assert(
      fc.property(lists, lists, lists, (a, b, c) => {
        expect(intersect(a, b)).toEqual(intersect(b, a));
        expect(merge(a, b)).toEqual(merge(b, a));
        expect(merge(merge(a, b), c)).toEqual(merge(a, merge(b, c)));
      }),
      RUNS,
    );
  });

  it('every point of a − b is in a and not in b', () => {
    fc.assert(
      fc.property(
        lists,
        lists,
        fc.integer({ min: BOUNDS.start, max: BOUNDS.end }),
        (a, b, point) => {
          if (covers(subtract(a, b), point)) {
            expect(covers(a, point)).toBe(true);
            expect(covers(b, point)).toBe(false);
          }
          expect(covers(subtract(a, b), point)).toBe(covers(a, point) && !covers(b, point));
        },
      ),
      RUNS,
    );
  });
});
