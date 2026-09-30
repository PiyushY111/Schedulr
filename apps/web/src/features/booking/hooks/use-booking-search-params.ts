import * as React from 'react';
import { useSearchParams } from 'react-router-dom';

import { fromIsoUtc, isValidZone, parseLocalDate, toIsoUtc } from '../../../lib/time.ts';
import type { IanaZone } from '../../../lib/time.ts';

import { isTimeFormat } from './use-time-format.ts';
import type { TimeFormat } from './use-time-format.ts';

/** The booking page's state, read from the URL; anything invalid is left out. */
export interface BookingSearch {
  month?: string;
  date?: string;
  tz?: IanaZone;
  duration?: number;
  /** Canonical UTC instant (`2026-10-05T04:30:00Z`). */
  slot?: string;
  fmt?: TimeFormat;
}

export type BookingSearchKey = keyof BookingSearch;
export type BookingSearchPatch = Partial<Record<BookingSearchKey, string | undefined>>;

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

function attempt<T>(read: () => T): T | undefined {
  try {
    return read();
  } catch {
    return undefined;
  }
}

export function parseBookingSearch(
  params: URLSearchParams,
  durations: readonly number[],
): BookingSearch {
  const search: BookingSearch = {};
  const month = params.get('month');
  if (month !== null && MONTH.test(month)) search.month = month;
  const date = params.get('date');
  if (date !== null && attempt(() => parseLocalDate(date))) search.date = date;
  const tz = params.get('tz');
  if (tz !== null && isValidZone(tz)) search.tz = tz;
  const duration = Number(params.get('duration'));
  if (durations.includes(duration)) search.duration = duration;
  const slot = params.get('slot');
  const instant = slot === null ? undefined : attempt(() => fromIsoUtc(slot));
  if (instant !== undefined) search.slot = toIsoUtc(instant);
  const fmt = params.get('fmt');
  if (isTimeFormat(fmt)) search.fmt = fmt;
  return search;
}

/**
 * URL-as-state for the booking page: deep links work, the back button leaves the page, and
 * everything else in the query (prefill `name`, `email`, `a1`…) is kept for the form step.
 */
export function useBookingSearchParams(durations: readonly number[]) {
  const [params, setParams] = useSearchParams();
  const search = React.useMemo(() => parseBookingSearch(params, durations), [params, durations]);
  const update = React.useCallback(
    (patch: BookingSearchPatch) => {
      setParams(
        (previous) => {
          const next = new URLSearchParams(previous);
          for (const [key, value] of Object.entries(patch)) {
            if (value === undefined) next.delete(key);
            else next.set(key, value);
          }
          return next;
        },
        { replace: true },
      );
    },
    [setParams],
  );
  return { search, params, update };
}
