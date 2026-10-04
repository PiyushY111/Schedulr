import type { Interval } from '../../../intervals';
import { MINUTE_MS } from '../../../time';

import type { CandidateCheck } from './types';

export interface MinGapSettings {
  minGapMin: number;
  bufferBeforeMin: number;
  bufferAfterMin: number;
}

/** Longest booking the backward scan has to look past (bookings never exceed a day). */
const MAX_BOOKING_MS = 24 * 60 * MINUTE_MS;

/** Index of the first booking starting at or after `at` (bookings sorted by start). */
function lowerBound(starts: readonly number[], at: number): number {
  let low = 0;
  let high = starts.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if ((starts[mid] ?? at) < at) low = mid + 1;
    else high = mid;
  }
  return low;
}

/**
 * Keeps at least `max(buffer, minGap)` minutes on each side between the candidate and every
 * existing booking. The larger of the two applies, never their sum.
 */
export function minGapCheck(
  bookings: readonly Interval[],
  { minGapMin, bufferBeforeMin, bufferAfterMin }: MinGapSettings,
): CandidateCheck {
  const sorted = [...bookings].sort((a, b) => a.start - b.start);
  const starts = sorted.map((booking) => booking.start);
  const before = Math.max(bufferBeforeMin, minGapMin) * MINUTE_MS;
  const after = Math.max(bufferAfterMin, minGapMin) * MINUTE_MS;
  return (candidate) => {
    const start = candidate.start - before;
    const end = candidate.end + after;
    for (const booking of sorted.slice(lowerBound(starts, start - MAX_BOOKING_MS))) {
      if (booking.start >= end) break;
      if (booking.end > start) return false;
    }
    return true;
  };
}
