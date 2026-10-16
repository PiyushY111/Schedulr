import webpush, { WebPushError } from 'web-push';

import type { Clock } from '../../lib/clock';

import type { PushSender } from './processor';

export interface VapidKeys {
  publicKey: string;
  privateKey: string;
  /** `mailto:` or https: who push services contact about abuse. */
  subject: string;
}

/** A push service's `Retry-After` (delay-seconds or HTTP date) in ms from `now`, if usable. */
export function retryAfterMs(value: string | undefined, now: number): number | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) return Number(trimmed) * 1000;
  // eslint-disable-next-line no-restricted-syntax -- Retry-After may be an RFC 7231 HTTP date
  const at = Date.parse(trimmed);
  return Number.isNaN(at) || at <= now ? undefined : at - now;
}

/**
 * Phase 10 M4: `web-push` (RFC 8291 encryption, RFC 8292 VAPID). Push-service answers become a
 * status code for the processor; network failures throw (BullMQ retries the job).
 */
export function createWebPushSender(keys: VapidKeys, clock: Clock): PushSender {
  const vapidDetails = {
    subject: keys.subject,
    publicKey: keys.publicKey,
    privateKey: keys.privateKey,
  };
  return {
    async send(subscription, payload, options) {
      try {
        const result = await webpush.sendNotification(subscription, payload, {
          ...options,
          vapidDetails,
        });
        return { statusCode: result.statusCode };
      } catch (error) {
        if (!(error instanceof WebPushError)) throw error;
        const header = error.headers['retry-after'];
        return { statusCode: error.statusCode, retryAfterMs: retryAfterMs(header, clock.now()) };
      }
    },
  };
}
