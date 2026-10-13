import { z } from 'zod';

import { optional } from './parsers';

/** base64url without padding: an uncompressed P-256 point (65 bytes → 87 chars), a key (32 → 43). */
const base64url = (length: number) =>
  z
    .string()
    .trim()
    .regex(new RegExp(`^[A-Za-z0-9_-]{${String(length)}}$`), 'Must be a base64url VAPID key');

const vapidSubject = z
  .string()
  .trim()
  .refine((value) => /^mailto:.+@.+/.test(value) || value.startsWith('https://'), {
    message: 'Must be a mailto: address or an https: URL',
  });

/** Phase 10 M4: the API serves the public key (`GET /push/public-key`); no rebuild on rotation. */
export const apiPushShape = { VAPID_PUBLIC_KEY: optional(base64url(87)) };

/** The worker signs push requests (VAPID, RFC 8292). Generate with `web-push generate-vapid-keys`. */
export const workerPushShape = {
  ...apiPushShape,
  VAPID_PRIVATE_KEY: optional(base64url(43)),
  VAPID_SUBJECT: optional(vapidSubject),
};

const KEYS = ['VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT'] as const;

interface PushInput {
  VAPID_PUBLIC_KEY?: string | undefined;
  VAPID_PRIVATE_KEY?: string | undefined;
  VAPID_SUBJECT?: string | undefined;
}

/** All three or none: without them browser notifications are simply off (also in production). */
export function refineWorkerPush(env: PushInput, ctx: z.RefinementCtx): void {
  const missing = KEYS.filter((key) => env[key] === undefined);
  if (missing.length === 0 || missing.length === KEYS.length) return;
  for (const key of missing) {
    ctx.addIssue({ code: 'custom', path: [key], message: 'Set every VAPID setting, or none' });
  }
}
