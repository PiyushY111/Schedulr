import type { Prisma } from '@scheduler/db';
import { toDbInstant } from '@scheduler/scheduling';
import type { EpochMs } from '@scheduler/scheduling';

import type { Database } from '../../lib/db';
import { SETTINGS_FIELDS } from '../event-types/event-settings.repository';

const EVENT_FIELDS = {
  id: true,
  slug: true,
  title: true,
  description: true,
  durations: true,
  defaultDuration: true,
  color: true,
  locations: true,
  visibility: true,
  kind: true,
} as const satisfies Prisma.EventTypeSelect;

const LIVE = { active: true, deletedAt: null } as const;

/** Read-only data for anonymous visitors: live events of one owner. */
export function createPublicRepository(prisma: Database) {
  return {
    /** Public (not secret) live events, in the owner's order. */
    listedEvents: (ownerId: string) =>
      prisma.eventType.findMany({
        where: { ownerId, ...LIVE, visibility: 'PUBLIC' },
        select: EVENT_FIELDS,
        orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
      }),

    /**
     * A live event by slug, secret ones included (the link is the secret). Hidden ones (Phase 11)
     * are reachable only through their single-use link or poll, never by slug.
     */
    eventBySlug: (ownerId: string, slug: string) =>
      prisma.eventType.findFirst({
        where: { ownerId, slug, ...LIVE, visibility: { not: 'HIDDEN' } },
        select: { ...EVENT_FIELDS, settings: { select: SETTINGS_FIELDS } },
      }),

    /**
     * Phase 11: a live event by id, hidden ones included. Only single-use links (whose token is
     * the credential) reach events this way.
     */
    eventById: (ownerId: string, eventTypeId: string) =>
      prisma.eventType.findFirst({
        where: { ownerId, id: eventTypeId, ...LIVE },
        select: { ...EVENT_FIELDS, settings: { select: SETTINGS_FIELDS } },
      }),

    /** Phase 12: names of the active attendees of the event's session at `start`, oldest first. */
    sessionAttendeeNames: async (eventTypeId: string, start: EpochMs) =>
      (
        await prisma.attendee.findMany({
          where: {
            status: { in: ['CONFIRMED', 'PENDING'] },
            booking: {
              eventTypeId,
              startUtc: toDbInstant(start),
              seatLimit: { not: null },
              status: { in: ['CONFIRMED', 'PENDING'] },
            },
          },
          select: { name: true },
          orderBy: { createdAt: 'asc' },
        })
      ).map((attendee) => attendee.name),
  };
}

export type PublicRepository = ReturnType<typeof createPublicRepository>;
export type PublicEventRow = Awaited<ReturnType<PublicRepository['listedEvents']>>[number];
