/**
 * Phase 10 M4: the browser side of Web Push. The service worker is registered (scope /app/) only
 * when the owner turns notifications on; permission is asked from that click.
 */
export const PUSH_SW_URL = '/push-sw.js';
export const PUSH_SW_SCOPE = '/app/';

export const isPushSupported = (): boolean =>
  typeof window !== 'undefined' &&
  'serviceWorker' in navigator &&
  'PushManager' in window &&
  'Notification' in window;

/** `Notification.permission`, or `default` where there is none. */
export const permissionOf = (): NotificationPermission =>
  'Notification' in window ? Notification.permission : 'default';

/** base64url (VAPID public key) → bytes, as `applicationServerKey` wants them. */
export function base64UrlToBytes(value: string): Uint8Array<ArrayBuffer> {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** This browser's current subscription, if notifications were turned on here. */
export async function currentSubscription(): Promise<PushSubscription | null> {
  if (!isPushSupported()) return null;
  const registration = await navigator.serviceWorker.getRegistration(PUSH_SW_SCOPE);
  return registration === undefined ? null : registration.pushManager.getSubscription();
}

/** Registers the worker and subscribes with the server's key; the JSON the API stores. */
export async function subscribeThisBrowser(publicKey: string): Promise<PushSubscriptionJSON> {
  const registration = await navigator.serviceWorker.register(PUSH_SW_URL, {
    scope: PUSH_SW_SCOPE,
  });
  const subscription = await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: base64UrlToBytes(publicKey),
  });
  return subscription.toJSON();
}

/** Unsubscribes this browser; the endpoint to forget on the server (null when none). */
export async function unsubscribeThisBrowser(): Promise<string | null> {
  const subscription = await currentSubscription();
  if (subscription === null) return null;
  await subscription.unsubscribe();
  return subscription.endpoint;
}
