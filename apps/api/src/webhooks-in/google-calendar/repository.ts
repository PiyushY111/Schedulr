import { toDbInstant } from '@scheduler/scheduling';

import type { Database } from '../../lib/db';

import type { StoredChannel } from './verify';

/** Phase 9 M1: the webhook's two reads/writes on Calendar (the worker owns the rest). */
export function createCalendarWebhookRepository(prisma: Database, now: () => number) {
  return {
    async findByChannel(channelId: string): Promise<StoredChannel | null> {
      const row = await prisma.calendar.findUnique({
        where: { watchChannelId: channelId },
        select: { id: true, watchResourceId: true, watchTokenHash: true },
      });
      const resourceId = row?.watchResourceId ?? null;
      const tokenHash = row?.watchTokenHash ?? null;
      if (row === null || resourceId === null || tokenHash === null) return null;
      return { calendarId: row.id, resourceId, tokenHash };
    },

    /** False for a notification older than the newest seen (Google may deliver out of order). */
    async recordNotification(calendarId: string, messageNumber: bigint): Promise<boolean> {
      const { count } = await prisma.calendar.updateMany({
        where: {
          id: calendarId,
          OR: [{ lastMessageNumber: null }, { lastMessageNumber: { lt: messageNumber } }],
        },
        data: { lastMessageNumber: messageNumber, lastNotificationAt: toDbInstant(now()) },
      });
      return count > 0;
    },
  };
}

export type CalendarWebhookRepository = ReturnType<typeof createCalendarWebhookRepository>;
