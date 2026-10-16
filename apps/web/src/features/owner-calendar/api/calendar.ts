import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as React from 'react';

import type {
  BookingConfirmation,
  CalendarBlockCreate,
  CalendarBlockCreated,
  CalendarBlockItem,
  CalendarResponse,
  CalendarToday,
  PauseState,
  QuickBlockResult,
} from '@scheduler/shared';

import { apiClient } from '../../../lib/api-client.ts';
import { invalidateAvailabilityViews } from '../../../lib/availability-queries.ts';
import { SCHEDULES_KEY } from '../../availability/api/schedules.ts';

export const OWNER_CALENDAR_KEY = ['owner-calendar'] as const;
/** Google changes arrive within seconds (push sync): keep the view close behind. */
const CALENDAR_STALE_MS = 15_000;

export const calendarRangeQuery = (from: string, to: string) =>
  queryOptions({
    queryKey: [...OWNER_CALENDAR_KEY, 'range', from, to] as const,
    queryFn: ({ signal }) =>
      apiClient.get<CalendarResponse>('/calendar', { query: { from, to }, signal }),
    staleTime: CALENDAR_STALE_MS,
    refetchOnWindowFocus: true,
  });

/** The visible range; the ones either side are fetched ahead so ◀ ▶ feel instant. */
export function useCalendarRange(
  current: { from: string; to: string },
  neighbours: readonly { from: string; to: string }[],
) {
  const queryClient = useQueryClient();
  const query = useQuery(calendarRangeQuery(current.from, current.to));
  const key = neighbours.map((range) => `${range.from}/${range.to}`).join('|');
  // Prefetching is a side effect of what is shown, not of a render: once per new neighbourhood.
  React.useEffect(() => {
    for (const range of neighbours) {
      // A failed prefetch is not an error: the range is fetched again when it is shown.
      queryClient.query(calendarRangeQuery(range.from, range.to)).catch(() => undefined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` captures `neighbours`.
  }, [queryClient, key]);
  return query;
}

export const calendarTodayQuery = queryOptions({
  queryKey: [...OWNER_CALENDAR_KEY, 'today'] as const,
  queryFn: ({ signal }) => apiClient.get<CalendarToday>('/calendar/today', { signal }),
  staleTime: CALENDAR_STALE_MS,
  refetchOnWindowFocus: true,
});

export const useToday = () => useQuery(calendarTodayQuery);

/** Every slot view and both calendar views follow a write. */
function useSettle() {
  const queryClient = useQueryClient();
  return () => invalidateAvailabilityViews(queryClient);
}

type RangeData = CalendarResponse | undefined;

/**
 * "Block this time": the chip appears at once in every cached range and goes again if Google
 * (or the API) refuses.
 */
export function useCreateBlock() {
  const queryClient = useQueryClient();
  const settle = useSettle();
  return useMutation({
    mutationFn: ({ block, key }: { block: CalendarBlockCreate; key: string }) =>
      apiClient.post<CalendarBlockCreated>('/calendar/blocks', block, {
        headers: { 'Idempotency-Key': key },
      }),
    onMutate: async ({ block, key }) => {
      await queryClient.cancelQueries({ queryKey: OWNER_CALENDAR_KEY });
      const previous = queryClient.getQueriesData<CalendarResponse>({
        queryKey: [...OWNER_CALENDAR_KEY, 'range'],
      });
      const optimistic: CalendarBlockItem = {
        kind: 'block',
        id: `pending-${key}`,
        startUtc: block.startUtc,
        endUtc: block.endUtc,
        externalEventId: '',
      };
      queryClient.setQueriesData<CalendarResponse>(
        { queryKey: [...OWNER_CALENDAR_KEY, 'range'] },
        (data: RangeData) => (data ? { ...data, items: [...data.items, optimistic] } : data),
      );
      return { previous };
    },
    onError: (_error, _variables, context) => {
      for (const [queryKey, data] of context?.previous ?? []) {
        queryClient.setQueryData(queryKey, data);
      }
    },
    onSettled: settle,
  });
}

export function useDeleteBlock() {
  const settle = useSettle();
  return useMutation({
    mutationFn: (externalEventId: string) =>
      apiClient.delete<undefined>(`/calendar/blocks/${encodeURIComponent(externalEventId)}`),
    onSettled: settle,
  });
}

export function usePause() {
  const settle = useSettle();
  return useMutation({
    mutationFn: (paused: boolean) =>
      paused
        ? apiClient.post<PauseState>('/calendar/quick/pause')
        : apiClient.delete<PauseState>('/calendar/quick/pause'),
    onSettled: settle,
  });
}

/** Block tomorrow writes a date override: the schedules' overrides refresh too. */
export function useQuickBlock() {
  const queryClient = useQueryClient();
  const settle = useSettle();
  return useMutation({
    mutationFn: (which: 'block-tomorrow' | 'block-rest-of-today') =>
      apiClient.post<QuickBlockResult>(`/calendar/quick/${which}`),
    onSettled: () =>
      Promise.all([settle(), queryClient.invalidateQueries({ queryKey: SCHEDULES_KEY })]),
  });
}

/** Phase 9 M9 `POST /bookings`: the owner books someone (with `override` after "Book anyway"). */
export function useOwnerBooking() {
  const queryClient = useQueryClient();
  const settle = useSettle();
  return useMutation({
    mutationFn: ({ body, key }: { body: object; key: string }) =>
      apiClient.post<BookingConfirmation>('/bookings', body, {
        headers: { 'Idempotency-Key': key },
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['bookings'] }),
    onSettled: settle,
  });
}
