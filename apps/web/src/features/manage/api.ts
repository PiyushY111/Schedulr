import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';

import { IDEMPOTENCY_KEY_HEADER } from '@scheduler/shared';
import type {
  BookingConfirmation,
  CancelRequest,
  ManageView,
  RescheduleRequest,
  SeriesCancel,
} from '@scheduler/shared';

import { apiClient } from '../../lib/api-client.ts';

const base = (token: string) => `/public/manage/${encodeURIComponent(token)}`;

export const manageQuery = (token: string) =>
  queryOptions({
    queryKey: ['manage', token] as const,
    queryFn: ({ signal }) => apiClient.get<ManageView>(base(token), { signal }),
  });

export function useReschedule(token: string) {
  return useMutation({
    mutationFn: ({ body, idempotencyKey }: { body: RescheduleRequest; idempotencyKey: string }) =>
      apiClient.post<BookingConfirmation>(`${base(token)}/reschedule`, body, {
        headers: { [IDEMPOTENCY_KEY_HEADER]: idempotencyKey },
      }),
  });
}

export function useCancelBooking(token: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CancelRequest) => apiClient.post<ManageView>(`${base(token)}/cancel`, body),
    onSuccess: (view) => {
      queryClient.setQueryData(manageQuery(token).queryKey, view);
    },
  });
}

/** Phase 13 M5: cancel one date of the series (by uid), or every later one. */
export function useCancelSeries(token: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: SeriesCancel) =>
      apiClient.post<ManageView>(`${base(token)}/series/cancel`, body),
    onSuccess: (view) => {
      queryClient.setQueryData(manageQuery(token).queryKey, view);
    },
  });
}
