import { pad, subtract } from '../../intervals';
import type { Interval } from '../../intervals';
import { MINUTE_MS } from '../../time';

/**
 * Stage 3: remove busy time, widened by the **new** meeting's buffers (decision D7): busy
 * `[bs, be)` blocks `[bs − bufferAfter, be + bufferBefore)` — a meeting ending right before it
 * needs its after-buffer free, one starting right after it its before-buffer.
 */
export function subtractBusy(
  avail: readonly Interval[],
  busy: readonly Interval[],
  bufferBeforeMin: number,
  bufferAfterMin: number,
): Interval[] {
  const blocked = busy.map((block) =>
    pad(block, bufferAfterMin * MINUTE_MS, bufferBeforeMin * MINUTE_MS),
  );
  return subtract(avail, blocked);
}
