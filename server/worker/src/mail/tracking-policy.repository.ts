import type { TrackingPolicy } from '@scheduler/email-engine';
import { trackingEnabledFor } from '@scheduler/shared';

import type { Database } from '../lib/db';

const preference = { select: { notificationPreference: { select: { emailTracking: true } } } };

/**
 * Phase 10 M8: the sending owner's per-category tracking switches. Booking mail follows the
 * booking's host; mail without a booking (digests) follows the owner it is addressed to. Anything
 * else (no owner found, no preferences row) is untracked.
 */
export function createTrackingPolicy(prisma: Database): TrackingPolicy {
  return {
    async isEnabled({ category, bookingId, to }) {
      const owner =
        bookingId === undefined
          ? await prisma.user.findFirst({ where: { email: to, role: 'OWNER' }, ...preference })
          : (
              await prisma.booking.findUnique({
                where: { id: bookingId },
                select: { host: preference },
              })
            )?.host;
      return trackingEnabledFor(owner?.notificationPreference?.emailTracking, category);
    },
  };
}
