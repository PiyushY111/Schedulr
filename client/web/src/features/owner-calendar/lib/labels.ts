import type { CalendarItem } from '@scheduler/shared';

import { formatSlotTime } from '../../../lib/time.ts';
import type { IanaZone } from '../../../lib/time.ts';

/** Lengths offered when blocking or booking from an empty cell, in minutes. */
export const DURATIONS = [15, 30, 60] as const;

export interface DisplayFormat {
  zone: IanaZone;
  hour12: boolean;
  locale: string;
}

/** "10:00 to 10:30" in the display zone. */
export const timeRange = (startUtc: string, endUtc: string, format: DisplayFormat): string =>
  `${formatSlotTime(startUtc, format.zone, format.hour12, format.locale)} to ${formatSlotTime(
    endUtc,
    format.zone,
    format.hour12,
    format.locale,
  )}`;

/** What an item is called on its chip (the visible text). */
export function itemTitle(item: CalendarItem): string {
  switch (item.kind) {
    case 'booking':
      return item.title;
    case 'busy':
      return 'Busy';
    case 'block':
      return 'Blocked';
    case 'focus':
      return item.label ?? 'Focus time';
    case 'holiday':
      return item.name;
    case 'vacation':
      return 'Vacation';
  }
}

/**
 * A chip's full accessible name: "Intro call · Asha Rao, 10:00 to 10:30, needs attention".
 * All-day items say so instead of a time.
 */
export function itemLabel(item: CalendarItem, format: DisplayFormat): string {
  const title = itemTitle(item);
  if (item.kind === 'holiday' || item.kind === 'vacation') return `${title}, all day`;
  if (item.kind === 'busy') {
    const when = item.isAllDay ? 'all day' : timeRange(item.startUtc, item.endUtc, format);
    return `${title} in ${item.calendarName}, ${when}`;
  }
  const parts = [title, timeRange(item.startUtc, item.endUtc, format)];
  if (item.kind === 'booking' && item.status === 'PENDING') parts.push('pending');
  if (item.kind === 'booking' && item.needsAttention !== null) parts.push('needs attention');
  return parts.join(', ');
}

/** Items that sit in the all-day lane rather than on the time grid. */
export const isAllDay = (item: CalendarItem): boolean =>
  item.kind === 'holiday' || item.kind === 'vacation' || (item.kind === 'busy' && item.isAllDay);
