import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';

import {
  invalidateDevices,
  pushDevicesQuery,
  pushPublicKeyQuery,
  saveSubscription,
} from './api.ts';
import {
  currentSubscription,
  isPushSupported,
  permissionOf,
  subscribeThisBrowser,
} from './lib/browser-push.ts';

const SUBSCRIPTION_CHANGED = 'push-subscription-change';

/**
 * Phase 10 M4, mounted once in the owner layout: keeps the API's copy of this browser's
 * subscription current. On load, a subscription the server lacks (removed elsewhere, or saved
 * before a VAPID rotation cleared the table) is sent again; when the service worker reports
 * `pushsubscriptionchange`, the browser is re-subscribed and the new one saved.
 */
export function usePushSync(): void {
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!isPushSupported() || permissionOf() !== 'granted') return;

    const resend = async () => {
      const subscription = await currentSubscription();
      if (subscription === null) return;
      const devices = await queryClient.query(pushDevicesQuery);
      if (devices.some((device) => device.endpoint === subscription.endpoint)) return;
      await saveSubscription(subscription.toJSON());
      await invalidateDevices(queryClient);
    };

    const resubscribe = async () => {
      const { publicKey } = await queryClient.query(pushPublicKeyQuery);
      if (publicKey === null) return;
      await saveSubscription(await subscribeThisBrowser(publicKey));
      await invalidateDevices(queryClient);
    };

    // Best effort in the background: Settings → Notifications shows the real state, and the
    // next app load tries again, so a failure here needs no message on every page.
    const ignore = () => undefined;
    const onMessage = (event: MessageEvent<unknown>) => {
      const type = (event.data as { type?: unknown } | null)?.type;
      if (type === SUBSCRIPTION_CHANGED) resubscribe().catch(ignore);
    };

    const container = navigator.serviceWorker;
    container.addEventListener('message', onMessage);
    resend().catch(ignore);
    return () => {
      container.removeEventListener('message', onMessage);
    };
  }, [queryClient]);
}
