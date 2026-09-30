import { formatSlotTime, fromIsoUtc, localDateOf } from '../../../lib/time.ts';
import type { IanaZone } from '../../../lib/time.ts';
import { longDate } from '../../availability/lib/calendar.ts';

/** `{ day: 'Friday, October 9, 2026', time: '10:30 – 11:00' }` in `zone`. */
export function describeWhen(
  startUtc: string,
  endUtc: string,
  zone: IanaZone,
  hour12: boolean,
  locale: string,
): { day: string; time: string } {
  const day = longDate(localDateOf(fromIsoUtc(startUtc), zone), locale);
  const time = `${formatSlotTime(startUtc, zone, hour12, locale)} – ${formatSlotTime(endUtc, zone, hour12, locale)}`;
  return { day, time };
}
