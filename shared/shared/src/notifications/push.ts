import { z } from 'zod';

const MAX_ENDPOINT_LENGTH = 2048;

/** A push service URL: https only (RFC 8030), never anything the browser did not give us. */
const endpoint = z
  .url({ protocol: /^https$/, error: 'A push endpoint must be an https URL' })
  .max(MAX_ENDPOINT_LENGTH);

const base64url = (min: number, max: number) =>
  z
    .string()
    .regex(/^[A-Za-z0-9_-]+={0,2}$/)
    .min(min)
    .max(max);

/** `POST /push/subscriptions`: `PushSubscription.toJSON()` from the browser (Phase 10 M4). */
export const pushSubscriptionSchema = z.object({
  endpoint,
  /** Epoch ms when the browser will drop it, if it says. */
  expirationTime: z.number().int().positive().nullable().optional(),
  keys: z.strictObject({
    /** P-256 public key (65 bytes). */
    p256dh: base64url(80, 100),
    /** Auth secret (16 bytes). */
    auth: base64url(16, 32),
  }),
});
export type PushSubscriptionInput = z.infer<typeof pushSubscriptionSchema>;

export const pushUnsubscribeSchema = z.strictObject({ endpoint });

/** `GET /push/public-key`: null when the install has no VAPID keys (push unavailable). */
export interface PushPublicKeyView {
  publicKey: string | null;
}

/** One browser in Settings → Notifications → Devices. */
export interface PushDeviceView {
  id: string;
  endpoint: string;
  userAgent: string | null;
  lastSuccessAt: string | null;
  createdAt: string;
}
