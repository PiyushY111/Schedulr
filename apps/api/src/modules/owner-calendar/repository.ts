import { z } from 'zod';

import { fromIsoDate, Prisma, toIsoDate } from '@scheduler/db';
import type { NeedsAttentionReason } from '@scheduler/db';
import { fromDbInstant, toDbInstant } from '@scheduler/scheduling';
import type { EpochMs, Interval } from '@scheduler/scheduling';
import { parseStoredRule } from '@scheduler/shared';

import type { Database } from '../../lib/db';
import { translateDbError } from '../../lib/db-errors';
import type { Logger } from '../../lib/logger';
import { hostedBy } from '../bookings/booking-hosts.repository';
import { snapshotOf } from '../bookings/booking.repository';
import type { LocationSnapshot } from '../bookings/booking.repository';

/** The owner, their default schedule (working hours and override dates live there). */
export interface CalendarOwner {
  name: string;
  timeZone: string;
  pausedAt: EpochMs | null;
  schedule: {
    id: string;
    timeZone: string;
    rules: { weekday: number; startMinute: number; endMinute: number }[];
  } | null;
}

export interface CalendarBookingRow {
  uid: string;
  start: EpochMs;
  end: EpochMs;
  title: string;
  status: 'PENDING' | 'CONFIRMED';
  inviteeName: string | null;
  eventTypeColor: string;
  meetingUrl: string | null;
  location: LocationSnapshot;
  externalEventId: string | null;
  needsAttention: NeedsAttentionReason | null;
}

export interface OwnerCalendarRow {
  id: string;
  name: string;
  color: string | null;
  checkConflicts: boolean;
  isDestination: boolean;
  ignoreFree: boolean;
  ignoreAllDay: boolean;
  ignoreDeclined: boolean;
  syncStatus: 'OK' | 'RESYNCING' | 'ERROR';
  lastSyncedAt: EpochMs | null;
  connectionActive: boolean;
}

export interface CalendarBusyRow {
  id: string;
  calendarId: string;
  externalEventId: string;
  start: EpochMs;
  end: EpochMs;
  transparency: string;
  isAllDay: boolean;
  selfResponse: string | null;
  bookingId: string | null;
  blockId: string | null;
}

/** A DateOverride as the working-hours stages read it (schedule-local date). */
export interface StoredOverride {
  date: string;
  unavailable: boolean;
  ranges: { startMinute: number; endMinute: number }[];
}

export interface FocusRuleRow {
  id: string;
  weekdays: number[];
  startMinute: number;
  endMinute: number;
  label: string | null;
}

/** Where a block is written: the destination calendar and its connection. */
export interface BlockCalendar {
  id: string;
  /** Google calendar id. */
  externalId: string;
  connectionId: string;
  connectionActive: boolean;
  writable: boolean;
}

export interface StoredBlock {
  calendarId: string;
  externalEventId: string;
  start: EpochMs;
  end: EpochMs;
  calendar: BlockCalendar;
}

export interface NewBlockRow {
  externalEventId: string;
  blockId: string;
  start: EpochMs;
  end: EpochMs;
}

const ACTIVE_STATUSES = ['PENDING', 'CONFIRMED'] as const;
const WRITABLE = new Set(['writer', 'owner']);

const rangesSchema = z.array(
  z.object({ startMinute: z.number().int(), endMinute: z.number().int() }),
);

interface RawBusyRow {
  id: string;
  calendarId: string;
  externalEventId: string;
  startUtc: Date;
  endUtc: Date;
  transparency: string;
  isAllDay: boolean;
  selfResponse: string | null;
  bookingId: string | null;
  blockId: string | null;
}

/**
 * Busy rows of the owner's calendars overlapping `range`: every block, plus the rows of calendars
 * that check conflicts. A `tstzrange &&` overlap, so Postgres uses `busy_blocks_calendar_range`.
 */
export const busyInQuery = (ownerId: string, range: Interval): Prisma.Sql => Prisma.sql`
  SELECT b.id, b.calendar_id AS "calendarId", b.external_event_id AS "externalEventId",
         b.start_utc AS "startUtc", b.end_utc AS "endUtc", b.transparency,
         b.is_all_day AS "isAllDay", b.self_response AS "selfResponse",
         b.booking_id AS "bookingId", b.block_id AS "blockId"
  FROM busy_blocks b
  JOIN calendars c ON c.id = b.calendar_id
  WHERE c.user_id = ${ownerId}::uuid
    AND (c.check_conflicts OR b.block_id IS NOT NULL)
    AND tstzrange(b.start_utc, b.end_utc, '[)')
        && tstzrange(${toDbInstant(range.start)}::timestamptz, ${toDbInstant(range.end)}::timestamptz, '[)')
  ORDER BY b.start_utc`;

const blockCalendarOf = (calendar: {
  id: string;
  externalId: string;
  connectionId: string;
  accessRole: string;
  connection: { status: string };
}): BlockCalendar => ({
  id: calendar.id,
  externalId: calendar.externalId,
  connectionId: calendar.connectionId,
  connectionActive: calendar.connection.status === 'ACTIVE',
  writable: WRITABLE.has(calendar.accessRole),
});

const BLOCK_CALENDAR_SELECT = {
  id: true,
  externalId: true,
  connectionId: true,
  accessRole: true,
  connection: { select: { status: true } },
} as const;

/** Phase 9 M7: reads for the owner calendar, and the block / quick-toggle writes. */
export function createOwnerCalendarRepository(prisma: Database, logger?: Logger) {
  return {
    async owner(ownerId: string): Promise<CalendarOwner | null> {
      const row = await prisma.user.findUnique({
        where: { id: ownerId },
        select: {
          name: true,
          timeZone: true,
          bookingsPausedAt: true,
          schedules: {
            where: { isDefault: true },
            take: 1,
            select: {
              id: true,
              timeZone: true,
              rules: { select: { weekday: true, startMinute: true, endMinute: true } },
            },
          },
        },
      });
      if (row === null) return null;
      return {
        name: row.name,
        timeZone: row.timeZone,
        pausedAt: row.bookingsPausedAt === null ? null : fromDbInstant(row.bookingsPausedAt),
        schedule: row.schedules[0] ?? null,
      };
    },

    /** Active bookings overlapping `range`, with the event's colour and the first invitee. */
    async bookingsIn(ownerId: string, range: Interval): Promise<CalendarBookingRow[]> {
      const rows = await prisma.booking.findMany({
        where: {
          ...hostedBy(ownerId),
          status: { in: [...ACTIVE_STATUSES] },
          startUtc: { lt: toDbInstant(range.end) },
          endUtc: { gt: toDbInstant(range.start) },
        },
        select: {
          uid: true,
          startUtc: true,
          endUtc: true,
          title: true,
          status: true,
          meetingUrl: true,
          location: true,
          externalEventId: true,
          needsAttention: true,
          eventType: { select: { color: true } },
          attendees: {
            where: { isGuest: false },
            select: { name: true },
            orderBy: { id: 'asc' },
            take: 1,
          },
        },
        orderBy: { startUtc: 'asc' },
      });
      return rows.map((row) => ({
        uid: row.uid,
        start: fromDbInstant(row.startUtc),
        end: fromDbInstant(row.endUtc),
        title: row.title,
        status: row.status as CalendarBookingRow['status'],
        inviteeName: row.attendees[0]?.name ?? null,
        eventTypeColor: row.eventType.color,
        meetingUrl: row.meetingUrl,
        location: snapshotOf(row.location),
        externalEventId: row.externalEventId,
        needsAttention: row.needsAttention,
      }));
    },

    /** Every calendar of the owner, with its sync state and its connection's health. */
    async calendars(ownerId: string): Promise<OwnerCalendarRow[]> {
      const rows = await prisma.calendar.findMany({
        where: { userId: ownerId },
        select: {
          id: true,
          name: true,
          color: true,
          checkConflicts: true,
          isDestination: true,
          ignoreFree: true,
          ignoreAllDay: true,
          ignoreDeclined: true,
          syncStatus: true,
          lastSyncedAt: true,
          connection: { select: { status: true } },
        },
        orderBy: [{ isPrimary: 'desc' }, { name: 'asc' }],
      });
      return rows.map(({ connection, lastSyncedAt, ...row }) => ({
        ...row,
        lastSyncedAt: lastSyncedAt === null ? null : fromDbInstant(lastSyncedAt),
        connectionActive: connection.status === 'ACTIVE',
      }));
    },

    /** See `busyInQuery`. */
    async busyIn(ownerId: string, range: Interval): Promise<CalendarBusyRow[]> {
      const rows = await prisma.$queryRaw<RawBusyRow[]>(busyInQuery(ownerId, range));
      return rows.map(({ startUtc, endUtc, ...row }) => ({
        ...row,
        start: fromDbInstant(startUtc),
        end: fromDbInstant(endUtc),
      }));
    },

    /** Holiday closures on `scheduleId`, dates `from`…`to` (inclusive, schedule-local). */
    async holidaysIn(
      scheduleId: string,
      from: string,
      to: string,
    ): Promise<{ date: string; holidayKey: string }[]> {
      const rows = await prisma.dateOverride.findMany({
        where: {
          scheduleId,
          source: 'HOLIDAY',
          date: { gte: fromIsoDate(from), lte: fromIsoDate(to) },
        },
        select: { date: true, holidayKey: true },
        orderBy: { date: 'asc' },
      });
      return rows.map((row) => ({ date: toIsoDate(row.date), holidayKey: row.holidayKey ?? '' }));
    },

    /** Vacations touching dates `from`…`to` (inclusive, owner-local). */
    async vacationsIn(ownerId: string, from: string, to: string) {
      const rows = await prisma.vacationPeriod.findMany({
        where: {
          ownerId,
          startDate: { lte: fromIsoDate(to) },
          endDate: { gte: fromIsoDate(from) },
        },
        select: { id: true, startDate: true, endDate: true, message: true },
        orderBy: { startDate: 'asc' },
      });
      return rows.map((row) => ({
        id: row.id,
        startDate: toIsoDate(row.startDate),
        endDate: toIsoDate(row.endDate),
        message: row.message,
      }));
    },

    /** Active FOCUS_BLOCK rules (invalid stored JSON is skipped, as the slot engine does). */
    async focusRules(ownerId: string): Promise<FocusRuleRow[]> {
      const rows = await prisma.globalRule.findMany({
        where: { ownerId, active: true, type: 'FOCUS_BLOCK' },
        select: { id: true, type: true, config: true },
        orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
      });
      return rows.flatMap((row) => {
        const rule = parseStoredRule(row.type, row.config);
        if (rule?.type !== 'FOCUS_BLOCK') return [];
        const { weekdays, startMinute, endMinute, label } = rule.config;
        return [{ id: row.id, weekdays, startMinute, endMinute, label: label ?? null }];
      });
    },

    /** Overrides on one schedule-local date (the rest-of-today block reads working hours). */
    async overridesOn(scheduleId: string, date: string): Promise<StoredOverride[]> {
      const rows = await prisma.dateOverride.findMany({
        where: { scheduleId, date: fromIsoDate(date) },
        select: { date: true, unavailable: true, ranges: true },
      });
      return rows.map((row) => ({
        date: toIsoDate(row.date),
        unavailable: row.unavailable,
        ranges: rangesSchema.parse(row.ranges),
      }));
    },

    /**
     * Sets `bookingsPausedAt` unless already set (a second pause keeps the first time).
     * @returns the stored value
     */
    async pause(ownerId: string, at: EpochMs): Promise<EpochMs | null> {
      await prisma.user.updateMany({
        where: { id: ownerId, bookingsPausedAt: null },
        data: { bookingsPausedAt: toDbInstant(at) },
      });
      const row = await prisma.user.findUnique({
        where: { id: ownerId },
        select: { bookingsPausedAt: true },
      });
      const pausedAt = row?.bookingsPausedAt ?? null;
      return pausedAt === null ? null : fromDbInstant(pausedAt);
    },

    async resume(ownerId: string): Promise<void> {
      await prisma.user.update({ where: { id: ownerId }, data: { bookingsPausedAt: null } });
    },

    /**
     * Closes one schedule-local date (`source = QUICK_BLOCK`). A date that already has an
     * override (manual, holiday or an earlier quick block) keeps it.
     * @returns false when nothing was written
     */
    async quickBlockDate(scheduleId: string, date: string): Promise<boolean> {
      try {
        const { count } = await prisma.dateOverride.createMany({
          data: [
            {
              scheduleId,
              date: fromIsoDate(date),
              unavailable: true,
              ranges: [],
              source: 'QUICK_BLOCK',
            },
          ],
          skipDuplicates: true,
        });
        return count > 0;
      } catch (error) {
        throw translateDbError(error, logger);
      }
    },

    /** The destination calendar blocks are written to, or null when there is none. */
    async destination(ownerId: string): Promise<BlockCalendar | null> {
      const row = await prisma.calendar.findFirst({
        where: { userId: ownerId, isDestination: true },
        select: BLOCK_CALENDAR_SELECT,
      });
      return row === null ? null : blockCalendarOf(row);
    },

    /**
     * Stores the block's busy row at once (optimistic). Keyed like sync's rows (calendar and
     * Google event id), so the next incremental pass rewrites this same row.
     */
    async upsertBlock(calendarId: string, block: NewBlockRow): Promise<void> {
      const values = {
        startUtc: toDbInstant(block.start),
        endUtc: toDbInstant(block.end),
        transparency: 'opaque',
        isAllDay: false,
        selfResponse: null,
        bookingId: null,
        blockId: block.blockId,
      };
      try {
        await prisma.busyBlock.upsert({
          where: {
            calendarId_externalEventId: { calendarId, externalEventId: block.externalEventId },
          },
          create: { calendarId, externalEventId: block.externalEventId, ...values },
          update: values,
        });
      } catch (error) {
        throw translateDbError(error, logger);
      }
    },

    /** One of the owner's blocks by Google event id, with the calendar it lives on. */
    async findBlock(ownerId: string, externalEventId: string): Promise<StoredBlock | null> {
      const row = await prisma.busyBlock.findFirst({
        where: { externalEventId, blockId: { not: null }, calendar: { userId: ownerId } },
        select: {
          calendarId: true,
          externalEventId: true,
          startUtc: true,
          endUtc: true,
          calendar: { select: BLOCK_CALENDAR_SELECT },
        },
      });
      if (row === null) return null;
      return {
        calendarId: row.calendarId,
        externalEventId: row.externalEventId,
        start: fromDbInstant(row.startUtc),
        end: fromDbInstant(row.endUtc),
        calendar: blockCalendarOf(row.calendar),
      };
    },

    async deleteBlock(calendarId: string, externalEventId: string): Promise<void> {
      await prisma.busyBlock.deleteMany({
        where: { calendarId, externalEventId, blockId: { not: null } },
      });
    },
  };
}

export type OwnerCalendarRepository = ReturnType<typeof createOwnerCalendarRepository>;
