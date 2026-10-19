import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';

import type { EventHosts, EventHostsUpdate } from '@scheduler/shared';

import { apiClient } from '../../../lib/api-client.ts';

import { EVENT_TYPES_KEY, eventTypeKey } from './event-types.ts';

export const eventHostsKey = (id: string) => [...eventTypeKey(id), 'hosts'] as const;

/** Phase 13 M2: the event's kind and assigned hosts (owner only). */
export const eventHostsQueryOptions = (id: string) =>
  queryOptions({
    queryKey: eventHostsKey(id),
    queryFn: async () =>
      (await apiClient.get<{ hosts: EventHosts }>(`/event-types/${encodeURIComponent(id)}/hosts`))
        .hosts,
  });

/** Saving hosts can change the event's kind: the list and the event refresh too. */
export function useSaveEventHosts(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: EventHostsUpdate) =>
      (
        await apiClient.put<{ hosts: EventHosts }>(
          `/event-types/${encodeURIComponent(id)}/hosts`,
          input,
        )
      ).hosts,
    onSuccess: (hosts) => {
      queryClient.setQueryData(eventHostsKey(id), hosts);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: EVENT_TYPES_KEY }),
  });
}

/** Phase 13 M3: round-robin counts start over now. */
export function useResetFairness(id: string) {
  return useMutation({
    mutationFn: () =>
      apiClient.post<undefined>(`/event-types/${encodeURIComponent(id)}/hosts/reset-fairness`),
  });
}
