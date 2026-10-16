import * as React from 'react';
import { useSearchParams } from 'react-router-dom';

import { BOOKING_TABS } from '@scheduler/shared';
import type { BookingTab } from '@scheduler/shared';

import type { BookingsFilters } from './api/queries.ts';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The API refuses shorter searches; shorter text simply does not filter yet. */
export const MIN_SEARCH = 2;

const isTab = (value: string | null): value is BookingTab =>
  BOOKING_TABS.includes(value as BookingTab);

export type BookingsParamKey =
  'tab' | 'q' | 'eventTypeId' | 'from' | 'to' | 'attention' | 'booking';

/**
 * `/app/bookings?tab=&q=&eventTypeId=&from=&to=&attention=1&booking=uid`: every view is a
 * shareable link.
 */
export function useBookingsParams() {
  const [params, setParams] = useSearchParams();
  const tab = isTab(params.get('tab')) ? (params.get('tab') as BookingTab) : 'upcoming';
  const q = params.get('q') ?? '';
  const eventTypeId = params.get('eventTypeId') ?? '';
  const from = params.get('from') ?? '';
  const to = params.get('to') ?? '';
  const attention = params.get('attention') === '1';
  const booking = params.get('booking') ?? undefined;

  const filters = React.useMemo<BookingsFilters>(
    () => ({
      tab,
      ...(q.trim().length >= MIN_SEARCH ? { q: q.trim() } : {}),
      ...(UUID.test(eventTypeId) ? { eventTypeId } : {}),
      ...(ISO_DATE.test(from) ? { from } : {}),
      ...(ISO_DATE.test(to) ? { to } : {}),
      ...(attention ? { needsAttention: 'true' as const } : {}),
    }),
    [tab, q, eventTypeId, from, to, attention],
  );

  const set = React.useCallback(
    (patch: Partial<Record<BookingsParamKey, string | undefined>>, replace = false) => {
      setParams(
        (previous) => {
          const next = new URLSearchParams(previous);
          for (const [key, value] of Object.entries(patch)) {
            if (value === undefined || value === '') next.delete(key);
            else next.set(key, value);
          }
          return next;
        },
        { replace },
      );
    },
    [setParams],
  );

  return { filters, raw: { q, eventTypeId, from, to }, booking, set };
}
