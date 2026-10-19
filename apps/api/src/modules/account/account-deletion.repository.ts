import type { PrismaClient } from '@scheduler/db';
import { toDbInstant } from '@scheduler/scheduling';
import type { EpochMs } from '@scheduler/scheduling';

import { hostedBy } from '../bookings/booking-hosts.repository';

/** Bookings that still need the host: live and not over yet. */
const LIVE_STATUSES = ['PENDING', 'CONFIRMED'] as const;

/**
 * Multi-user (2026-10-16): removes an account and everything it owns. Most rows cascade from
 * `users`, but bookings keep RESTRICT keys (to the host, the event type and from answers to
 * questions) as a guard against accidental deletes, so they go first, explicitly, and the links,
 * polls and snippets that point at those bookings go before them.
 */
export function createAccountDeletionRepository(prisma: PrismaClient) {
  return {
    countUpcomingBookings: (userId: string, nowMs: EpochMs): Promise<number> =>
      prisma.booking.count({
        // Phase 13 M1: hosting someone else's booking counts too (its host row would vanish).
        where: {
          ...hostedBy(userId),
          status: { in: [...LIVE_STATUSES] },
          endUtc: { gt: toDbInstant(nowMs) },
        },
      }),

    async deleteAccount(userId: string): Promise<void> {
      await prisma.$transaction([
        prisma.singleUseLink.deleteMany({ where: { ownerId: userId } }),
        prisma.poll.deleteMany({ where: { ownerId: userId } }),
        prisma.shareSnippet.deleteMany({ where: { ownerId: userId } }),
        prisma.booking.deleteMany({ where: { hostId: userId } }),
        prisma.user.delete({ where: { id: userId } }),
      ]);
    },
  };
}

export type AccountDeletionRepository = ReturnType<typeof createAccountDeletionRepository>;
