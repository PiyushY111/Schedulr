import { fromDbInstant, toDbInstant } from '@scheduler/scheduling';

import type { Database } from '../../lib/db';

export interface TrackedMessage {
  trackingEnabled: boolean;
  /** Epoch ms; null until the mailer has sent it. */
  sentAt: number | null;
}

export type TrackingEventType = 'OPENED' | 'CLICKED';

export interface TrackingRepository {
  findMessage: (messageId: string) => Promise<TrackedMessage | null>;
  /** The stored click target; null for an unknown (message, index). */
  findLink: (messageId: string, index: number) => Promise<string | null>;
  /** Epoch ms of the latest event of `type`, or null. */
  lastEventAt: (messageId: string, type: TrackingEventType) => Promise<number | null>;
  recordEvent: (
    messageId: string,
    type: TrackingEventType,
    detail: Record<string, string | number | boolean>,
    at: number,
  ) => Promise<void>;
}

/** Phase 10 M8: open/click events on the message timeline (the only Prisma caller here). */
export function createTrackingRepository(prisma: Database): TrackingRepository {
  return {
    async findMessage(messageId) {
      const row = await prisma.emailMessage.findUnique({
        where: { id: messageId },
        select: { trackingEnabled: true, sentAt: true },
      });
      if (row === null) return null;
      return {
        trackingEnabled: row.trackingEnabled,
        sentAt: row.sentAt === null ? null : fromDbInstant(row.sentAt),
      };
    },

    async findLink(messageId, index) {
      const row = await prisma.emailLink.findUnique({
        where: { messageId_index: { messageId, index } },
        select: { url: true },
      });
      return row?.url ?? null;
    },

    async lastEventAt(messageId, type) {
      const row = await prisma.emailEvent.findFirst({
        where: { messageId, type },
        orderBy: { createdAt: 'desc' },
        select: { createdAt: true },
      });
      return row === null ? null : fromDbInstant(row.createdAt);
    },

    async recordEvent(messageId, type, detail, at) {
      await prisma.emailEvent.create({
        data: { messageId, type, detail, createdAt: toDbInstant(at) },
      });
    },
  };
}
