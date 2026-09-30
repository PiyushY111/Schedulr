import {
  infiniteQueryOptions,
  queryOptions,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query';

import type { BookingDetail, BookingListItem, BookingTab } from '@scheduler/shared';

import { apiClient } from '../../../lib/api-client.ts';

export interface BookingsFilters {
  tab: BookingTab;
  q?: string | undefined;
  eventTypeId?: string | undefined;
  /** Dates in the owner's zone, both inclusive. */
  from?: string | undefined;
  to?: string | undefined;
}

const BOOKINGS_KEY = ['bookings'] as const;

export const bookingsQuery = (filters: BookingsFilters) =>
  infiniteQueryOptions({
    queryKey: [...BOOKINGS_KEY, filters] as const,
    queryFn: ({ pageParam, signal }) =>
      apiClient.getWithMeta<BookingListItem[]>('/bookings', {
        query: { ...filters, cursor: pageParam },
        signal,
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.meta.nextCursor ?? undefined,
  });

export const bookingQuery = (uid: string) =>
  queryOptions({
    queryKey: ['booking', uid] as const,
    queryFn: ({ signal }) =>
      apiClient.get<BookingDetail>(`/bookings/${encodeURIComponent(uid)}`, { signal }),
  });

function useStoreDetail() {
  const queryClient = useQueryClient();
  return (detail: BookingDetail) => {
    queryClient.setQueryData(bookingQuery(detail.uid).queryKey, detail);
  };
}

export function useCancelOwnerBooking(uid: string) {
  const queryClient = useQueryClient();
  const store = useStoreDetail();
  return useMutation({
    mutationFn: (reason: string | undefined) =>
      apiClient.post<BookingDetail>(
        `/bookings/${encodeURIComponent(uid)}/cancel`,
        reason === undefined ? {} : { reason },
      ),
    onSuccess: (detail) => {
      store(detail);
      void queryClient.invalidateQueries({ queryKey: BOOKINGS_KEY });
    },
  });
}

export function useUpdateNotes(uid: string) {
  const store = useStoreDetail();
  return useMutation({
    mutationFn: (ownerNotes: string | null) =>
      apiClient.patch<BookingDetail>(`/bookings/${encodeURIComponent(uid)}/notes`, { ownerNotes }),
    onSuccess: store,
  });
}
