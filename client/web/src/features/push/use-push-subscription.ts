import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import {
  forgetSubscription,
  invalidateDevices,
  pushPublicKeyQuery,
  saveSubscription,
} from './api.ts';
import {
  currentSubscription,
  isPushSupported,
  permissionOf,
  subscribeThisBrowser,
  unsubscribeThisBrowser,
} from './lib/browser-push.ts';

/** What Settings shows for this browser. */
export type PushStatus = 'loading' | 'unsupported' | 'unconfigured' | 'denied' | 'off' | 'on';

/** This browser's subscription endpoint (null when notifications are off here). */
export const thisBrowserQuery = queryOptions({
  queryKey: ['push', 'this-browser'],
  queryFn: async () => (await currentSubscription())?.endpoint ?? null,
  staleTime: Infinity,
});

/**
 * Phase 10 M4: this browser's push state, and turning it on (permission asked from the click) or
 * off (unsubscribed here and forgotten by the API).
 */
export function usePushSubscription() {
  const queryClient = useQueryClient();
  const supported = isPushSupported();
  const key = useQuery({ ...pushPublicKeyQuery, enabled: supported });
  const endpoint = useQuery({ ...thisBrowserQuery, enabled: supported });

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: thisBrowserQuery.queryKey }),
      invalidateDevices(queryClient),
    ]);
  };

  const enable = useMutation({
    mutationFn: async () => {
      const publicKey = key.data?.publicKey;
      if (!publicKey) return;
      if ((await Notification.requestPermission()) !== 'granted') return;
      await saveSubscription(await subscribeThisBrowser(publicKey));
    },
    onSettled: refresh,
  });

  const disable = useMutation({
    mutationFn: async () => {
      const forgotten = await unsubscribeThisBrowser();
      if (forgotten !== null) await forgetSubscription(forgotten);
    },
    onSettled: refresh,
  });

  return {
    status: statusOf(supported, key.data?.publicKey, endpoint.data),
    endpoint: endpoint.data ?? null,
    error: key.error ?? endpoint.error,
    enable,
    disable,
  };
}

function statusOf(
  supported: boolean,
  publicKey: string | null | undefined,
  endpoint: string | null | undefined,
): PushStatus {
  if (!supported) return 'unsupported';
  if (publicKey === undefined || endpoint === undefined) return 'loading';
  if (publicKey === null) return 'unconfigured';
  const permission = permissionOf();
  if (permission === 'denied') return 'denied';
  return endpoint !== null && permission === 'granted' ? 'on' : 'off';
}
