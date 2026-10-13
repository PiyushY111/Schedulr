import { approximateReason, verifyTrackingToken } from '@scheduler/email-engine/tracking';
import type { TrackingClaims, TrackingKeys } from '@scheduler/email-engine/tracking';

import type { Clock } from '../../lib/clock';

import type { TrackingRepository } from './tracking.repository';

/** Mail clients re-fetch images on every redraw: one open per message per minute at most. */
export const OPEN_DEDUPE_MS = 60_000;

export interface TrackingServiceDeps {
  repository: TrackingRepository;
  /** Null when no key is configured (production with tracking never enabled): nothing verifies. */
  keys: TrackingKeys | null;
  clock: Clock;
}

type Detail = Record<string, string | number | boolean>;

/**
 * Phase 10 M8: the open pixel and click redirects. The token only names a stored link
 * (message, index), so a click can never be sent anywhere the email did not already point.
 * Proxy and scanner hits are recorded but flagged `approximate`.
 */
export function createTrackingService({ repository, keys, clock }: TrackingServiceDeps) {
  const claimsOf = (token: string, kind: TrackingClaims['kind'], now: number) => {
    if (keys === null) return null;
    const claims = verifyTrackingToken(token, keys, now);
    return claims?.kind === kind ? claims : null;
  };

  /** The tracked message with how trustworthy this hit is; null when there is nothing to record. */
  async function trackedHit(messageId: string, userAgent: string | undefined, now: number) {
    const message = await repository.findMessage(messageId);
    if (!message?.trackingEnabled) return null;
    const { sentAt } = message;
    const reason = approximateReason({
      userAgent,
      sinceSentMs: sentAt === null ? null : now - sentAt,
    });
    const detail: Detail = reason === null ? { approximate: false } : { approximate: true, reason };
    return detail;
  }

  return {
    /** Never throws for a bad token: the pixel answers the same either way (no information leak). */
    async open(token: string, userAgent: string | undefined): Promise<void> {
      const now = clock.now();
      const claims = claimsOf(token, 'open', now);
      if (claims === null) return;
      const detail = await trackedHit(claims.messageId, userAgent, now);
      if (detail === null) return;
      const last = await repository.lastEventAt(claims.messageId, 'OPENED');
      if (last !== null && now - last < OPEN_DEDUPE_MS) return;
      await repository.recordEvent(claims.messageId, 'OPENED', detail, now);
    },

    /** The stored target URL, or null (404) for anything invalid, expired or unknown. */
    async click(token: string, userAgent: string | undefined): Promise<string | null> {
      const now = clock.now();
      const claims = claimsOf(token, 'click', now);
      if (claims === null) return null;
      const url = await repository.findLink(claims.messageId, claims.index);
      if (url === null) return null;
      const detail = await trackedHit(claims.messageId, userAgent, now);
      if (detail !== null) {
        await repository.recordEvent(
          claims.messageId,
          'CLICKED',
          { index: claims.index, ...detail },
          now,
        );
      }
      return url;
    },
  };
}

export type TrackingService = ReturnType<typeof createTrackingService>;
