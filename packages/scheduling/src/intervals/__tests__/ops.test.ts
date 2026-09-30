import { describe, expect, it } from 'vitest';

import { contains, interval, isEmpty, overlaps } from '../interval';
import type { Interval } from '../interval';
import {
  clamp,
  intersect,
  intersectAll,
  merge,
  normalize,
  pad,
  subtract,
  totalDuration,
} from '../ops';

const list = (...pairs: [number, number][]): Interval[] =>
  pairs.map(([start, end]) => ({ start, end }));

describe('interval', () => {
  it('throws when the end is before the start', () => {
    expect(() => interval(5, 3)).toThrow(RangeError);
  });

  it('is half-open: touching intervals do not overlap', () => {
    expect(overlaps(interval(0, 10), interval(10, 20))).toBe(false);
    expect(overlaps(interval(0, 10), interval(9, 20))).toBe(true);
    expect(isEmpty(interval(4, 4))).toBe(true);
    expect(contains(interval(0, 10), interval(2, 10))).toBe(true);
    expect(contains(interval(0, 10), interval(2, 11))).toBe(false);
  });
});

describe('normalize', () => {
  //  1 ██ 3 █ 4    5 ██ 7     (plus an empty [2,2))
  it('sorts, drops empties and merges overlapping and touching intervals', () => {
    expect(normalize(list([5, 7], [1, 3], [3, 4], [2, 2]))).toEqual(list([1, 4], [5, 7]));
  });

  it('does not change its input', () => {
    const input = list([5, 7], [1, 3]);
    normalize(input);

    expect(input).toEqual(list([5, 7], [1, 3]));
  });
});

describe('subtract', () => {
  //  0 ██████████ 10  minus  2 █ 3, 5 ██ 7
  it('splits one interval into several parts', () => {
    expect(subtract(list([0, 10]), list([2, 3], [5, 7]))).toEqual(list([0, 2], [3, 5], [7, 10]));
  });

  //  0 ██ 2   4 ██ 6  minus  1 ████ 5
  it('removes one interval that spans several', () => {
    expect(subtract(list([0, 2], [4, 6]), list([1, 5]))).toEqual(list([0, 1], [5, 6]));
  });

  it('with nothing to remove returns the normalized input; from nothing returns nothing', () => {
    expect(subtract(list([3, 4], [0, 2], [1, 3]), [])).toEqual(list([0, 4]));
    expect(subtract([], list([0, 5]))).toEqual([]);
  });

  it('removes everything when the removal covers it', () => {
    expect(subtract(list([2, 4], [6, 8]), list([0, 10]))).toEqual([]);
  });
});

describe('intersect', () => {
  //  0 █████ 5   8 ████ 12  ∩  3 ██████ 9
  it('keeps only the shared parts', () => {
    expect(intersect(list([0, 5], [8, 12]), list([3, 9]))).toEqual(list([3, 5], [8, 9]));
  });

  it('is empty when the lists only touch', () => {
    expect(intersect(list([0, 5]), list([5, 9]))).toEqual([]);
  });
});

describe('intersectAll', () => {
  it('handles no lists, one list and several lists', () => {
    expect(intersectAll([])).toEqual([]);
    expect(intersectAll([list([4, 6], [0, 5])])).toEqual(list([0, 6]));
    expect(intersectAll([list([0, 10]), list([2, 8]), list([5, 12])])).toEqual(list([5, 8]));
  });
});

describe('merge, clamp, pad, totalDuration', () => {
  it('merges two lists', () => {
    expect(merge(list([0, 2]), list([2, 4], [6, 7]))).toEqual(list([0, 4], [6, 7]));
  });

  it('clamp cuts both ends and drops intervals outside the bounds', () => {
    expect(clamp(list([0, 3], [4, 6], [8, 12], [20, 30]), interval(2, 10))).toEqual(
      list([2, 3], [4, 6], [8, 10]),
    );
  });

  it('pads an interval', () => {
    expect(pad(interval(10, 20), 5, 3)).toEqual(interval(5, 23));
  });

  it('sums the covered time without double counting', () => {
    expect(totalDuration(list([0, 5], [3, 8], [10, 11]))).toBe(9);
  });
});
