import type { BookingDetail, BookingListItem } from '@scheduler/shared';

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

/** An answer as text (lists joined, booleans as Yes/No). */
export const answerText = (value: unknown): string => {
  if (Array.isArray(value)) return value.map(String).join(', ');
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  return '—';
};

export const STATUS_LABELS: Record<BookingListItem['status'], string> = {
  PENDING: 'Pending',
  CONFIRMED: 'Confirmed',
  CANCELLED: 'Cancelled',
  RESCHEDULED: 'Rescheduled',
  DECLINED: 'Declined',
  EXPIRED: 'Expired',
};

export const HISTORY_LABELS: Readonly<Partial<Record<string, string>>> = {
  CREATED: 'Booked',
  RESCHEDULED: 'Rescheduled',
  CANCELLED: 'Cancelled',
  NOTE_UPDATED: 'Notes edited',
  ATTENDEE_ADDED: 'Someone joined',
  ATTENDEE_CANCELLED: 'Someone gave up their seat',
  ATTENDEE_MOVED: 'Someone moved to another time',
  APPROVED: 'Request approved',
  DECLINED: 'Request declined',
  EXPIRED: 'Request expired',
};

export const isActive = (status: BookingListItem['status']): boolean =>
  status === 'CONFIRMED' || status === 'PENDING';

/** Phase 13 M5: live dates of the booking's series after it (what "this and later" adds). */
export function laterDatesOf(booking: BookingDetail): number {
  const { series } = booking;
  if (series === null) return 0;
  return series.occurrences.filter(
    (date) =>
      (date.status === 'CONFIRMED' || date.status === 'PENDING') &&
      date.uid !== booking.uid &&
      date.startUtc > booking.startUtc,
  ).length;
}
