import type { Interval } from './interval';

/**
 * Interval algebra over half-open `[start, end)` epoch-ms intervals. Every function is pure, sorts
 * once and then sweeps linearly, and returns a **normalized** list: sorted, non-empty, and neither
 * overlapping nor touching.
 */

/** Sort by start, drop empties, merge overlapping and touching intervals ([1,3) + [3,5) → [1,5)). */
export function normalize(list: readonly Interval[]): Interval[] {
  const sorted = list.filter((i) => i.end > i.start).sort((a, b) => a.start - b.start);
  const out: Interval[] = [];
  for (const next of sorted) {
    const last = out.at(-1);
    if (last !== undefined && next.start <= last.end) {
      out[out.length - 1] = { start: last.start, end: Math.max(last.end, next.end) };
    } else {
      out.push({ start: next.start, end: next.end });
    }
  }
  return out;
}

export const merge = (a: readonly Interval[], b: readonly Interval[]): Interval[] =>
  normalize([...a, ...b]);

/** `from` minus `remove`: a removal may span several intervals, and one interval may split in several. */
export function subtract(from: readonly Interval[], remove: readonly Interval[]): Interval[] {
  const removals = normalize(remove);
  const out: Interval[] = [];
  let first = 0;
  for (const current of normalize(from)) {
    // Removals ending before this interval can't touch it or any later one.
    while ((removals[first]?.end ?? Infinity) <= current.start) first += 1;
    let cursor = current.start;
    for (let k = first; k < removals.length; k += 1) {
      const removal = removals[k];
      if (removal === undefined || removal.start >= current.end) break;
      if (removal.start > cursor) out.push({ start: cursor, end: removal.start });
      cursor = Math.max(cursor, removal.end);
    }
    if (cursor < current.end) out.push({ start: cursor, end: current.end });
  }
  return out;
}

export function intersect(a: readonly Interval[], b: readonly Interval[]): Interval[] {
  const left = normalize(a);
  const right = normalize(b);
  const out: Interval[] = [];
  let i = 0;
  let j = 0;
  for (
    let x = left[i], y = right[j];
    x !== undefined && y !== undefined;
    x = left[i], y = right[j]
  ) {
    const start = Math.max(x.start, y.start);
    const end = Math.min(x.end, y.end);
    if (start < end) out.push({ start, end });
    if (x.end < y.end) i += 1;
    else j += 1;
  }
  return out;
}

/** Common time of every list (Phase 13 collective events); no lists means no time. */
export function intersectAll(lists: readonly (readonly Interval[])[]): Interval[] {
  const [head, ...rest] = lists;
  if (head === undefined) return [];
  return rest.reduce<Interval[]>((acc, next) => intersect(acc, next), normalize(head));
}

export const clamp = (list: readonly Interval[], bounds: Interval): Interval[] =>
  intersect(list, [bounds]);

export const pad = (i: Interval, beforeMs: number, afterMs: number): Interval => ({
  start: i.start - beforeMs,
  end: i.end + afterMs,
});

/** Total covered time; overlapping parts count once. */
export const totalDuration = (list: readonly Interval[]): number =>
  normalize(list).reduce((sum, i) => sum + (i.end - i.start), 0);
