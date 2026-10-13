import { fromDbInstant, toDbInstant } from '@scheduler/scheduling';

import type { Database } from '../../lib/db';

import { MAX_PUSH_FAILURES } from './processor';
import type { PushRepository } from './processor';

/** Phase 10 M4: subscriptions and the booking summary a push shows (worker Prisma caller). */
export function createPushRepository(prisma: Database): PushRepository {
  return {
    subscriptions: (userId) =>
      prisma.pushSubscription.findMany({
        where: { userId },
        select: { id: true, endpoint: true, p256dh: true, auth: true, failureCount: true },
      }),

    async booking(bookingId) {
      const row = await prisma.booking.findUnique({
        where: { id: bookingId },
        select: {
          uid: true,
          title: true,
          startUtc: true,
          endUtc: true,
          host: { select: { timeZone: true, timeFormat: true } },
          attendees: { select: { name: true }, orderBy: { isGuest: 'asc' }, take: 1 },
        },
      });
      if (row === null) return null;
      return {
        uid: row.uid,
        title: row.title,
        start: fromDbInstant(row.startUtc),
        end: fromDbInstant(row.endUtc),
        inviteeName: row.attendees[0]?.name ?? 'Invitee',
        timeZone: row.host.timeZone,
        timeFormat: row.host.timeFormat,
      };
    },

    async markSuccess(id, at) {
      await prisma.pushSubscription.updateMany({
        where: { id },
        data: { lastSuccessAt: toDbInstant(at), failureCount: 0 },
      });
    },

    async recordFailure(id) {
      await prisma.pushSubscription.updateMany({
        where: { id },
        data: { failureCount: { increment: 1 } },
      });
      const row = await prisma.pushSubscription.findUnique({
        where: { id },
        select: { failureCount: true },
      });
      // Gone meanwhile (another device answer removed it): nothing left to count.
      return row?.failureCount ?? MAX_PUSH_FAILURES;
    },

    async remove(id) {
      await prisma.pushSubscription.deleteMany({ where: { id } });
    },

    async cleanup(now) {
      const { count } = await prisma.pushSubscription.deleteMany({
        where: {
          OR: [
            { expiresAt: { lte: toDbInstant(now) } },
            { failureCount: { gte: MAX_PUSH_FAILURES } },
          ],
        },
      });
      return count;
    },
  };
}
