import { formatSlotTime, fromIsoUtc, localDateOf } from '../../lib/time.ts';
import type { IanaZone } from '../../lib/time.ts';
import { dayHeading } from '../booking/lib/format.ts';

/** `Monday, October 19, 09:00` in the viewer's zone. */
export const pollTimeLabel = (iso: string, zone: IanaZone, hour12: boolean, locale: string) =>
  `${dayHeading(localDateOf(fromIsoUtc(iso), zone), locale)}, ${formatSlotTime(iso, zone, hour12, locale)}`;

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/** "closes in 2 days", "closes in 5 hours", "closes soon", "voting closed". */
export function closesIn(deadline: string, now: number): string {
  const left = fromIsoUtc(deadline) - now;
  if (left <= 0) return 'voting closed';
  if (left >= DAY_MS) {
    const days = Math.floor(left / DAY_MS);
    return `closes in ${String(days)} day${days === 1 ? '' : 's'}`;
  }
  if (left >= HOUR_MS) {
    const hours = Math.floor(left / HOUR_MS);
    return `closes in ${String(hours)} hour${hours === 1 ? '' : 's'}`;
  }
  return 'closes soon';
}
