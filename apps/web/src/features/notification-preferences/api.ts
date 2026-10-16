import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import type { NotificationPreferencesInput, NotificationPreferencesView } from '@scheduler/shared';

import { apiClient } from '../../lib/api-client.ts';

export const notificationPreferencesQuery = queryOptions({
  queryKey: ['notification-preferences'],
  queryFn: ({ signal }) =>
    apiClient.get<NotificationPreferencesView>('/notification-preferences', { signal }),
});

export const useNotificationPreferences = () => useQuery(notificationPreferencesQuery);

/** The PUT body: every setting, without the read-only zone and tracking flag. */
export const inputOf = ({
  timeZone: _zone,
  trackingAvailable: _available,
  ...input
}: NotificationPreferencesView): NotificationPreferencesInput => input;

/**
 * Saves the whole set right away (switches and selects have no Save button). The page shows the
 * change at once and puts it back if the save fails.
 */
export function useSaveNotificationPreferences() {
  const queryClient = useQueryClient();
  const key = notificationPreferencesQuery.queryKey;
  return useMutation({
    mutationFn: (next: NotificationPreferencesView) =>
      apiClient.put<NotificationPreferencesView>('/notification-preferences', inputOf(next)),
    onMutate: async (next) => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData(key);
      queryClient.setQueryData(key, next);
      return { previous };
    },
    onError: (_error, _next, context) => {
      if (context?.previous !== undefined) queryClient.setQueryData(key, context.previous);
    },
    onSuccess: (saved) => {
      queryClient.setQueryData(key, saved);
    },
  });
}
