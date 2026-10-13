import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import type { PushDeviceView, PushPublicKeyView } from '@scheduler/shared';

import { apiClient } from '../../lib/api-client.ts';
import type { RequestOptions } from '../../lib/api-client.ts';

const PUSH_KEY = ['push'] as const;

export const pushPublicKeyQuery = queryOptions({
  queryKey: [...PUSH_KEY, 'public-key'],
  queryFn: ({ signal }) => apiClient.get<PushPublicKeyView>('/push/public-key', { signal }),
  staleTime: Infinity,
});

export const pushDevicesQuery = queryOptions({
  queryKey: [...PUSH_KEY, 'devices'],
  queryFn: ({ signal }) => apiClient.get<PushDeviceView[]>('/push/subscriptions', { signal }),
});

export const usePushDevices = () => useQuery(pushDevicesQuery);

/** Tells the API about this browser's subscription (idempotent: upsert by endpoint). */
export const saveSubscription = (subscription: PushSubscriptionJSON) =>
  apiClient.post<PushDeviceView>('/push/subscriptions', subscription);

/** DELETE with a body: `request` sends `options.body` for any method (RequestOptions omits it). */
export const forgetSubscription = (endpoint: string) =>
  apiClient.delete<undefined>('/push/subscriptions', { body: { endpoint } } as RequestOptions);

export function useRemoveDevice() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      apiClient.delete<undefined>(`/push/subscriptions/${encodeURIComponent(id)}`),
    onSettled: () => queryClient.invalidateQueries({ queryKey: pushDevicesQuery.queryKey }),
  });
}

export const useSendTestPush = () =>
  useMutation({ mutationFn: () => apiClient.post<{ queued: true }>('/push/test', {}) });

export const invalidateDevices = (queryClient: ReturnType<typeof useQueryClient>) =>
  queryClient.invalidateQueries({ queryKey: pushDevicesQuery.queryKey });
