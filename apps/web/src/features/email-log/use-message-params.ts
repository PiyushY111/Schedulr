import * as React from 'react';
import { useSearchParams } from 'react-router-dom';

import { EMAIL_CATEGORY_VALUES, EMAIL_STATUS_VALUES } from '@scheduler/shared';

import { addDays, parseLocalDate, startOfLocalDay, toIsoUtc } from '../../lib/time.ts';
import type { IanaZone } from '../../lib/time.ts';

import type { MessageFilters } from './api.ts';

/** The API refuses shorter searches; shorter text simply does not filter yet. */
export const MIN_MESSAGE_SEARCH = 3;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type MessageParamKey = 'status' | 'category' | 'q' | 'domain' | 'from' | 'to' | 'bookingId';

const oneOf = (values: readonly string[], value: string | null) =>
  value !== null && values.includes(value) ? value : '';

/**
 * `/app/email/messages?status=&category=&q=&domain=&from=&to=&bookingId=`: every view of the log is a
 * link. Dates are the owner's local dates, sent to the API as instants in their zone.
 */
export function useMessageParams(zone: IanaZone) {
  const [params, setParams] = useSearchParams();
  const raw = {
    status: oneOf(EMAIL_STATUS_VALUES, params.get('status')),
    category: oneOf(EMAIL_CATEGORY_VALUES, params.get('category')),
    q: params.get('q') ?? '',
    domain: params.get('domain') ?? '',
    from: params.get('from') ?? '',
    to: params.get('to') ?? '',
    bookingId: params.get('bookingId') ?? '',
  };

  const { status, category, q, domain, from, to, bookingId } = raw;
  const filters = React.useMemo<MessageFilters>(() => {
    const search = q.trim();
    return {
      ...(status === '' ? {} : { status }),
      ...(category === '' ? {} : { category }),
      ...(search.length >= MIN_MESSAGE_SEARCH ? { q: search } : {}),
      ...(domain.trim() === '' ? {} : { domain: domain.trim().toLowerCase() }),
      ...(ISO_DATE.test(from)
        ? { from: toIsoUtc(startOfLocalDay(parseLocalDate(from), zone)) }
        : {}),
      ...(ISO_DATE.test(to)
        ? { to: toIsoUtc(startOfLocalDay(addDays(parseLocalDate(to), 1), zone)) }
        : {}),
      ...(UUID.test(bookingId) ? { bookingId } : {}),
    };
  }, [status, category, q, domain, from, to, bookingId, zone]);

  const set = React.useCallback(
    (patch: Partial<Record<MessageParamKey, string | undefined>>, replace = false) => {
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

  return { raw, filters, set };
}
