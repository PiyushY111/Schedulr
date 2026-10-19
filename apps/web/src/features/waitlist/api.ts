import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';

import type {
  BotCheck,
  WaitlistEntryView,
  WaitlistJoin,
  WaitlistJoined,
  WaitlistLeaveView,
  WaitlistOfferView,
} from '@scheduler/shared';

import { apiClient } from '../../lib/api-client.ts';

/** Phase 13 M6: waitlists — joining, the claim and leave links, and the owner's list. */
const enc = encodeURIComponent;

export function useJoinWaitlist(username: string, slug: string) {
  return useMutation({
    meta: { handlesRateLimit: true },
    mutationFn: ({ body, bot }: { body: WaitlistJoin; bot?: BotCheck | undefined }) =>
      apiClient.post<WaitlistJoined>(
        `/public/waitlist/${enc(username)}/${enc(slug)}`,
        bot === undefined ? body : { ...body, bot },
      ),
  });
}

export const waitlistOfferQuery = (token: string) =>
  queryOptions({
    queryKey: ['waitlist-offer', token] as const,
    queryFn: ({ signal }) =>
      apiClient.get<WaitlistOfferView>(`/public/w/${enc(token)}`, { signal }),
    retry: false,
  });

export const waitlistLeaveQuery = (token: string) =>
  queryOptions({
    queryKey: ['waitlist-leave', token] as const,
    queryFn: ({ signal }) =>
      apiClient.get<WaitlistLeaveView>(`/public/waitlist/leave/${enc(token)}`, { signal }),
    retry: false,
  });

export function useLeaveWaitlist(token: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => apiClient.post<WaitlistLeaveView>(`/public/waitlist/leave/${enc(token)}`),
    onSuccess: (view) => {
      queryClient.setQueryData(waitlistLeaveQuery(token).queryKey, view);
    },
  });
}

export const eventWaitlistQuery = (eventTypeId: string) =>
  queryOptions({
    queryKey: ['event-types', eventTypeId, 'waitlist'] as const,
    queryFn: ({ signal }) =>
      apiClient.get<WaitlistEntryView[]>(`/event-types/${enc(eventTypeId)}/waitlist`, { signal }),
  });

export function useRemoveWaitlistEntry(eventTypeId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (entryId: string) =>
      apiClient.delete(`/event-types/${enc(eventTypeId)}/waitlist/${enc(entryId)}`),
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: eventWaitlistQuery(eventTypeId).queryKey }),
  });
}

export function useOfferNow(eventTypeId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (entryId: string) =>
      apiClient.post(`/event-types/${enc(eventTypeId)}/waitlist/${enc(entryId)}/offer`, {}),
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: eventWaitlistQuery(eventTypeId).queryKey }),
  });
}
