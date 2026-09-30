import { z } from 'zod';

import { fromIsoDate, toIsoDate } from '@scheduler/db';
import type { WeekStart } from '@scheduler/db';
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

export interface SlotsRepository {
  /** Live and active, by the owner's username and the event's slug (both case-insensitive). */
  findPublicEventType: (username: string, slug: string) => Promise<SlotEventType | null>;
  /** Any live event of the owner, active or not (the owner preview). */
  findOwnerEventType: (ownerId: string, eventTypeId: string) => Promise<SlotEventType | null>;
  /** The given schedule, or the owner's default when `scheduleId` is null. */
  findSchedule: (ownerId: string, scheduleId: string | null) => Promise<SlotSchedule | null>;
  /** Overrides on host-local dates `from`…`to`, both inclusive. */
  findOverrides: (scheduleId: string, from: string, to: string) => Promise<SlotOverride[]>;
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

export function createSlotsRepository(prisma: Database): SlotsRepository {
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
