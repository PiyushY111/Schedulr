import {
  infiniteQueryOptions,
  queryOptions,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query';

import type {
  AttentionAction,
  EditLocation,
  BookingDetail,
  BookingListItem,
  BookingTab,
  BulkApproval,
  BulkApprovalResult,
} from '@scheduler/shared';

import { apiClient } from '../../../lib/api-client.ts';
import { env } from '../../../lib/env.ts';

export interface BookingsFilters {
  tab: BookingTab;
  q?: string | undefined;
  eventTypeId?: string | undefined;
  /** Dates in the owner's zone, both inclusive. */
  from?: string | undefined;
  to?: string | undefined;
  /** Phase 9 M3: only bookings whose Google event changed outside the app. */
  needsAttention?: 'true' | undefined;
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
    /** Phase 13 M5: `future` also cancels every later date of the booking's series. */
    mutationFn: ({
      reason,
      scope = 'one',
    }: {
      reason?: string | undefined;
      scope?: 'one' | 'future';
    }) =>
      apiClient.post<BookingDetail>(`/bookings/${encodeURIComponent(uid)}/cancel`, {
        ...(reason === undefined ? {} : { reason }),
        ...(scope === 'one' ? {} : { scope }),
      }),
    onSuccess: (detail) => {
      store(detail);
      void queryClient.invalidateQueries({ queryKey: BOOKINGS_KEY });
    },
  });
}

/** Phase 13 M3: move a round-robin booking to another host (`userId` omitted: the next fair one). */
export function useReassignBooking(uid: string) {
  const queryClient = useQueryClient();
  const store = useStoreDetail();
  return useMutation({
    mutationFn: (userId: string | undefined) =>
      apiClient.post<BookingDetail>(
        `/bookings/${encodeURIComponent(uid)}/reassign`,
        userId === undefined ? {} : { userId },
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

/** Phase 9 M3: keep (write the event back to Google), cancel, or dismiss a needs-attention flag. */
export function useResolveAttention(uid: string) {
  const queryClient = useQueryClient();
  const store = useStoreDetail();
  return useMutation({
    mutationFn: (action: AttentionAction) =>
      apiClient.post<BookingDetail>(`/bookings/${encodeURIComponent(uid)}/resolve-attention`, {
        action,
      }),
    onSuccess: (detail) => {
      store(detail);
      void queryClient.invalidateQueries({ queryKey: BOOKINGS_KEY });
    },
  });
}

// --- Phase 10 M3: owner actions ---------------------------------------------------------------

function useBookingAction<I>(
  uid: string,
  send: (path: string, input: I) => Promise<BookingDetail>,
) {
  const queryClient = useQueryClient();
  const store = useStoreDetail();
  return useMutation({
    mutationFn: (input: I) => send(`/bookings/${encodeURIComponent(uid)}`, input),
    onSuccess: (detail) => {
      store(detail);
      void queryClient.invalidateQueries({ queryKey: BOOKINGS_KEY });
    },
  });
}

export const useRequestReschedule = (uid: string) =>
  useBookingAction(uid, (base, message: string | undefined) =>
    apiClient.post<BookingDetail>(
      `${base}/request-reschedule`,
      message === undefined ? {} : { message },
    ),
  );

export const useEditLocation = (uid: string) =>
  useBookingAction(uid, (base, input: EditLocation) =>
    apiClient.patch<BookingDetail>(`${base}/location`, input),
  );

export const useResendConfirmation = (uid: string) =>
  useBookingAction(uid, (base, audience: 'invitee' | 'owner') =>
    apiClient.post<BookingDetail>(`${base}/resend-confirmation`, { audience }),
  );

export const useMarkNoShow = (uid: string) =>
  useBookingAction(uid, (base, { attendeeId, noShow }: { attendeeId: string; noShow: boolean }) =>
    apiClient.post<BookingDetail>(`${base}/attendees/${encodeURIComponent(attendeeId)}/no-show`, {
      noShow,
    }),
  );

/** Phase 12 M2: one request (a booking, or one group attendee) approved or declined. */
export interface DecisionInput {
  attendeeId?: string | undefined;
  reason?: string | undefined;
}

const decisionPath = (base: string, attendeeId: string | undefined, action: string) =>
  attendeeId === undefined
    ? `${base}/${action}`
    : `${base}/attendees/${encodeURIComponent(attendeeId)}/${action}`;

export const useApproveRequest = (uid: string) =>
  useBookingAction(uid, (base, { attendeeId }: DecisionInput) =>
    apiClient.post<BookingDetail>(decisionPath(base, attendeeId, 'approve'), {}),
  );

export const useDeclineRequest = (uid: string) =>
  useBookingAction(uid, (base, { attendeeId, reason }: DecisionInput) =>
    apiClient.post<BookingDetail>(
      decisionPath(base, attendeeId, 'decline'),
      reason === undefined ? {} : { reason },
    ),
  );

/** Phase 12 M2: up to 50 requests at once; each item says whether it worked. */
export function useBulkDecision() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: BulkApproval) =>
      apiClient.post<BulkApprovalResult[]>('/bookings/approvals', input),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: BOOKINGS_KEY });
    },
  });
}

/** Phase 12: give one group attendee's seat back (they get an email; the last seat ends it). */
export const useCancelAttendee = (uid: string) =>
  useBookingAction(uid, (base, { attendeeId, reason }: { attendeeId: string; reason?: string }) =>
    apiClient.post<BookingDetail>(
      `${base}/attendees/${encodeURIComponent(attendeeId)}/cancel`,
      reason === undefined ? {} : { reason },
    ),
  );

/** A plain link (the browser streams the download); same filters as the list. */
export function exportCsvUrl({ tab, q, eventTypeId, from, to, needsAttention }: BookingsFilters) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries({ tab, eventTypeId, from, to, q, needsAttention })) {
    if (value !== undefined) query.set(key, value);
  }
  return `${env.VITE_API_URL.replace(/\/+$/, '')}/bookings/export.csv?${query.toString()}`;
}
