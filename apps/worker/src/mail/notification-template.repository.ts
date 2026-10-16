import type { TemplateLookup } from '@scheduler/email-engine';
import { fromDbInstant } from '@scheduler/scheduling';

import type { Database } from '../lib/db';

const NONE = { event: null, global: null } as const;

/**
 * Phase 10 M2: the owner's overrides that can apply to one booking email — its event type's row
 * and the global row — in one query. Read at send time so edits reach queued reminders too.
 */
export function createNotificationTemplateRepository(prisma: Database): TemplateLookup {
  return {
    async candidates(bookingId, { trigger, audience }) {
      const booking = await prisma.booking.findUnique({
        where: { id: bookingId },
        select: { hostId: true, eventTypeId: true },
      });
      if (booking === null) return NONE;
      const rows = await prisma.notificationTemplate.findMany({
        where: {
          ownerId: booking.hostId,
          trigger,
          audience,
          OR: [{ eventTypeId: booking.eventTypeId }, { eventTypeId: null }],
        },
        select: { id: true, eventTypeId: true, subject: true, body: true, updatedAt: true },
      });
      const toStored = (row: (typeof rows)[number] | undefined) =>
        row === undefined
          ? null
          : {
              id: row.id,
              subject: row.subject,
              body: row.body,
              updatedAt: fromDbInstant(row.updatedAt),
            };
      return {
        event: toStored(rows.find((row) => row.eventTypeId !== null)),
        global: toStored(rows.find((row) => row.eventTypeId === null)),
      };
    },
  };
}
