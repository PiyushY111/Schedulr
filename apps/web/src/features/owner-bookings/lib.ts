import type { BookingListItem } from '@scheduler/shared';

import { fromIsoUtc, localDateOf } from '../../lib/time.ts';
import type { IanaZone } from '../../lib/time.ts';

export interface DayGroup {
  date: string;
  bookings: BookingListItem[];
}

/** Pages flattened (a row seen twice, e.g. after a refetch shifted a page, is kept once). */
export function uniqueByUid(pages: readonly (readonly BookingListItem[])[]): BookingListItem[] {
  const seen = new Set<string>();
  return pages.flat().filter((booking) => {
    if (seen.has(booking.uid)) return false;
    seen.add(booking.uid);
    return true;
  });
}

/** Consecutive bookings on the same day in the owner's zone, in list order. */
export function groupByDay(bookings: readonly BookingListItem[], zone: IanaZone): DayGroup[] {
  const groups: DayGroup[] = [];
  for (const booking of bookings) {
    const date = localDateOf(fromIsoUtc(booking.startUtc), zone);
    const last = groups.at(-1);
    if (last?.date === date) last.bookings.push(booking);
    else groups.push({ date, bookings: [booking] });
  }
  return groups;
}

export const STATUS_LABELS: Record<BookingListItem['status'], string> = {
  PENDING: 'Pending',
  CONFIRMED: 'Confirmed',
  CANCELLED: 'Cancelled',
  RESCHEDULED: 'Rescheduled',
};

export const HISTORY_LABELS: Readonly<Partial<Record<string, string>>> = {
  CREATED: 'Booked',
  RESCHEDULED: 'Rescheduled',
  CANCELLED: 'Cancelled',
  NOTE_UPDATED: 'Notes edited',
};

export const isActive = (status: BookingListItem['status']): boolean =>
  status === 'CONFIRMED' || status === 'PENDING';
