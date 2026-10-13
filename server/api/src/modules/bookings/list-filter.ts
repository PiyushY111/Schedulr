import { addDays, parseZone, startOfLocalDay, toIsoUtc } from '@scheduler/scheduling';
import type { EpochMs, LocalDate } from '@scheduler/scheduling';
import type { BookingTab, OwnerBookingsQuery } from '@scheduler/shared';

import type { OwnerBookingRow, OwnerListFilter } from './owner.repository';

/**
 * The bookings list's filter (tab aside) from its query: owner-zone dates become an instant range.
 * The CSV export (Phase 10 M3) uses the very same function, so both always agree.
 */
export function listFilterOf(
  hostId: string,
  query: OwnerBookingsQuery,
  ownerTimeZone: string,
  now: EpochMs,
): OwnerListFilter {
  const zone = parseZone(ownerTimeZone);
  const range =
    query.from === undefined && query.to === undefined
      ? undefined
      : {
          start: query.from === undefined ? 0 : startOfLocalDay(query.from as LocalDate, zone),
          end:
            query.to === undefined
              ? Number.MAX_SAFE_INTEGER
              : startOfLocalDay(addDays(query.to as LocalDate, 1), zone),
        };
  return {
    hostId,
    now,
    eventTypeId: query.eventTypeId,
    range,
    q: query.q,
    needsAttention: query.needsAttention,
  };
}

/** The keyset cursor's sort key for a row of `tab`. */
export const sortKeyOf = (tab: BookingTab, row: OwnerBookingRow) =>
  toIsoUtc(tab === 'cancelled' ? (row.cancelledAt ?? row.start) : row.start);
