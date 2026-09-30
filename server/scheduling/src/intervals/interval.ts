import type { EpochMs } from '../time/types';

/** Half-open `[start, end)` in epoch ms: a meeting ending at 10:00 does not touch one starting at 10:00. */
export interface Interval {
  readonly start: EpochMs;
  readonly end: EpochMs;
}

export function interval(start: EpochMs, end: EpochMs): Interval {
  if (end < start)
    throw new RangeError(`Interval ends before it starts: [${String(start)}, ${String(end)})`);
  return { start, end };
}

export const isEmpty = (i: Interval): boolean => i.end <= i.start;

export const overlaps = (a: Interval, b: Interval): boolean => a.start < b.end && b.start < a.end;

/** An empty `inner` is contained when it lies within `outer`'s bounds. */
export const contains = (outer: Interval, inner: Interval): boolean =>
  outer.start <= inner.start && inner.end <= outer.end;
