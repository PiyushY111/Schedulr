import { Prisma } from '@scheduler/db';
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

/**
 * Blocks overlapping `range`. Written as a `tstzrange &&` overlap so Postgres can use the GiST
 * index `busy_blocks_calendar_range`; `start < end AND end > start` would only use the btree on
 * `start_utc` and read every older block of the calendar.
 */
export const blocksInQuery = (
  calendarIds: readonly string[],
  range: Interval,
): Prisma.Sql => Prisma.sql`
  SELECT calendar_id AS "calendarId", start_utc AS "startUtc", end_utc AS "endUtc", transparency,
         is_all_day AS "isAllDay", self_response AS "selfResponse", booking_id AS "bookingId"
  FROM busy_blocks
  WHERE calendar_id = ANY(${[...calendarIds]}::uuid[])
    AND tstzrange(start_utc, end_utc, '[)')
        && tstzrange(${toDbInstant(range.start)}::timestamptz, ${toDbInstant(range.end)}::timestamptz, '[)')`;

/**
 * Phase 9 M7: time the owner blocked from the calendar, on any of their calendars. The block lives
 * on the destination calendar, which need not check conflicts, so it is read on its own.
 */
export const ownerBlocksInQuery = (ownerId: string, range: Interval): Prisma.Sql => Prisma.sql`
  SELECT b.start_utc AS "startUtc", b.end_utc AS "endUtc"
  FROM busy_blocks b
  JOIN calendars c ON c.id = b.calendar_id
  WHERE c.user_id = ${ownerId}::uuid
    AND b.block_id IS NOT NULL
    AND tstzrange(b.start_utc, b.end_utc, '[)')
        && tstzrange(${toDbInstant(range.start)}::timestamptz, ${toDbInstant(range.end)}::timestamptz, '[)')`;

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

    /** Phase 13: the user has a Google connection that needs reconnecting (busy time unknown). */
    hasBrokenConnection: async (userId: string): Promise<boolean> =>
      (await prisma.calendarConnection.count({
        where: { userId, status: { not: 'ACTIVE' } },
      })) > 0,

    /** Blocks overlapping `range` (see `blocksInQuery`). */
    blocksIn: (calendarIds: readonly string[], range: Interval): Promise<BusyBlockRow[]> =>
      calendarIds.length === 0
        ? Promise.resolve([])
        : prisma.$queryRaw<BusyBlockRow[]>(blocksInQuery(calendarIds, range)),

    /** Phase 9 M7: the owner's blocks overlapping `range`, whatever the calendar's toggles. */
    ownerBlocksIn: (
      ownerId: string,
      range: Interval,
    ): Promise<{ startUtc: Date; endUtc: Date }[]> =>
      prisma.$queryRaw<{ startUtc: Date; endUtc: Date }[]>(ownerBlocksInQuery(ownerId, range)),
  };
}

export type BusyRepository = ReturnType<typeof createBusyRepository>;
