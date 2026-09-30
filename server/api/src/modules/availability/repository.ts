import { z } from 'zod';

import { fromIsoDate, toIsoDate } from '@scheduler/db';
import type { Prisma, WeekStart } from '@scheduler/db';
import { fromDbInstant, toDbInstant } from '@scheduler/scheduling';
import type { Interval } from '@scheduler/scheduling';
import type { SettingsRow } from '@scheduler/shared';

import type { Database } from '../../lib/db';
import { SETTINGS_FIELDS, settingsRowOf } from '../event-types/event-settings.repository';

export interface SlotEventType {
  id: string;
  ownerId: string;
  durations: number[];
  defaultDuration: number;
  weekStart: WeekStart;
  settings: SettingsRow;
}

export interface SlotSchedule {
  id: string;
  timeZone: string;
  rules: { weekday: number; startMinute: number; endMinute: number }[];
}

export interface SlotOverride {
  date: string;
  unavailable: boolean;
  ranges: { startMinute: number; endMinute: number }[];
}

/** An active booking of the host, with its own event's buffers (Phase 6). */
export interface SlotBooking {
  id: string;
  start: number;
  end: number;
  eventTypeId: string;
  bufferBeforeMin: number;
  bufferAfterMin: number;
}

export interface SlotsRepository {
  /** Live and active, by the owner's username and the event's slug (both case-insensitive). */
  findPublicEventType: (username: string, slug: string) => Promise<SlotEventType | null>;
  /** Any live event of the owner, active or not (the owner preview). */
  findOwnerEventType: (ownerId: string, eventTypeId: string) => Promise<SlotEventType | null>;
  /** The given schedule, or the owner's default when `scheduleId` is null. */
  findSchedule: (ownerId: string, scheduleId: string | null) => Promise<SlotSchedule | null>;
  /** Overrides on host-local dates `from`…`to`, both inclusive. */
  findOverrides: (scheduleId: string, from: string, to: string) => Promise<SlotOverride[]>;
  /** The host's PENDING/CONFIRMED bookings overlapping `range` (the ones that block time). */
  findActiveBookings: (hostId: string, range: Interval) => Promise<SlotBooking[]>;
}

const EVENT_SELECT = {
  id: true,
  ownerId: true,
  durations: true,
  defaultDuration: true,
  owner: { select: { weekStart: true } },
  settings: { select: SETTINGS_FIELDS },
} as const;

interface EventRow {
  id: string;
  ownerId: string;
  durations: number[];
  defaultDuration: number;
  owner: { weekStart: WeekStart };
  settings: Parameters<typeof settingsRowOf>[0] | null;
}

/** The API always creates the settings row with the event; without it nothing is bookable. */
const toSlotEventType = (row: EventRow | null): SlotEventType | null =>
  row?.settings
    ? {
        id: row.id,
        ownerId: row.ownerId,
        durations: row.durations,
        defaultDuration: row.defaultDuration,
        weekStart: row.owner.weekStart,
        settings: settingsRowOf(row.settings),
      }
    : null;

const rangesSchema = z.array(
  z.object({ startMinute: z.number().int(), endMinute: z.number().int() }),
);

/** Works on the client or on a transaction (the booking recheck runs on its transaction). */
export function createSlotsRepository(
  prisma: Database | Prisma.TransactionClient,
): SlotsRepository {
  return {
    findPublicEventType: async (username, slug) =>
      toSlotEventType(
        await prisma.eventType.findFirst({
          where: { slug, active: true, deletedAt: null, owner: { username } },
          select: EVENT_SELECT,
        }),
      ),

    findOwnerEventType: async (ownerId, eventTypeId) =>
      toSlotEventType(
        await prisma.eventType.findFirst({
          where: { id: eventTypeId, ownerId, deletedAt: null },
          select: EVENT_SELECT,
        }),
      ),

    findSchedule: (ownerId, scheduleId) =>
      prisma.schedule.findFirst({
        where: scheduleId === null ? { ownerId, isDefault: true } : { id: scheduleId, ownerId },
        select: {
          id: true,
          timeZone: true,
          rules: { select: { weekday: true, startMinute: true, endMinute: true } },
        },
      }),

    async findActiveBookings(hostId, range) {
      const rows = await prisma.booking.findMany({
        where: {
          hostId,
          status: { in: ['PENDING', 'CONFIRMED'] },
          startUtc: { lt: toDbInstant(range.end) },
          endUtc: { gt: toDbInstant(range.start) },
        },
        select: {
          id: true,
          startUtc: true,
          endUtc: true,
          eventTypeId: true,
          eventType: {
            select: { settings: { select: { bufferBeforeMin: true, bufferAfterMin: true } } },
          },
        },
      });
      return rows.map((row) => ({
        id: row.id,
        start: fromDbInstant(row.startUtc),
        end: fromDbInstant(row.endUtc),
        eventTypeId: row.eventTypeId,
        bufferBeforeMin: row.eventType.settings?.bufferBeforeMin ?? 0,
        bufferAfterMin: row.eventType.settings?.bufferAfterMin ?? 0,
      }));
    },

    async findOverrides(scheduleId, from, to) {
      const rows = await prisma.dateOverride.findMany({
        where: { scheduleId, date: { gte: fromIsoDate(from), lte: fromIsoDate(to) } },
        select: { date: true, unavailable: true, ranges: true },
        orderBy: { date: 'asc' },
      });
      return rows.map((row) => ({
        date: toIsoDate(row.date),
        unavailable: row.unavailable,
        ranges: rangesSchema.parse(row.ranges),
      }));
    },
  };
}
