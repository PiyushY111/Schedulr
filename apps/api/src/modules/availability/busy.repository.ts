import { toDbInstant } from '@scheduler/scheduling';
import type { Interval } from '@scheduler/scheduling';

import type { Database } from '../../lib/db';

export interface ConflictCalendar {
  id: string;
  externalId: string;
  connectionId: string;
  lastSyncedAt: Date | null;
  ignoreFree: boolean;
  ignoreAllDay: boolean;
  ignoreDeclined: boolean;
}

export interface BusyBlockRow {
  calendarId: string;
  startUtc: Date;
  endUtc: Date;
  transparency: string;
  isAllDay: boolean;
  selfResponse: string | null;
  bookingId: string | null;
}

/** Imported Google busy time (Phase 5 M4): the slots endpoint reads it, the worker writes it. */
export function createBusyRepository(prisma: Database) {
  return {
    /** Calendars that block the owner's time, on connections that still work. */
    conflictCalendars: (ownerId: string): Promise<ConflictCalendar[]> =>
      prisma.calendar.findMany({
        where: { userId: ownerId, checkConflicts: true, connection: { status: 'ACTIVE' } },
        select: {
          id: true,
          externalId: true,
          connectionId: true,
          lastSyncedAt: true,
          ignoreFree: true,
          ignoreAllDay: true,
          ignoreDeclined: true,
        },
      }),

    /** Blocks overlapping `range` (served by the GiST index busy_blocks_calendar_range). */
    blocksIn: (calendarIds: readonly string[], range: Interval): Promise<BusyBlockRow[]> =>
      prisma.busyBlock.findMany({
        where: {
          calendarId: { in: [...calendarIds] },
          startUtc: { lt: toDbInstant(range.end) },
          endUtc: { gt: toDbInstant(range.start) },
        },
        select: {
          calendarId: true,
          startUtc: true,
          endUtc: true,
          transparency: true,
          isAllDay: true,
          selfResponse: true,
          bookingId: true,
        },
      }),
  };
}

export type BusyRepository = ReturnType<typeof createBusyRepository>;
