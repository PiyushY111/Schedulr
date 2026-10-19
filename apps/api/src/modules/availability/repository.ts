import { z } from 'zod';

import { fromIsoDate, toIsoDate } from '@scheduler/db';
import type { EventKind, EventVisibility, Prisma, WeekStart } from '@scheduler/db';
import { fromDbInstant, toDbInstant } from '@scheduler/scheduling';
import type { Interval } from '@scheduler/scheduling';
import { parseStoredRule } from '@scheduler/shared';
import type { GlobalRule, SettingsRow } from '@scheduler/shared';

import type { Database } from '../../lib/db';
import { hostedBy } from '../bookings/booking-hosts.repository';
import { SETTINGS_FIELDS, settingsRowOf } from '../event-types/event-settings.repository';

export interface SlotEventType {
  id: string;
  ownerId: string;
  durations: number[];
  defaultDuration: number;
  weekStart: WeekStart;
  /** Secret events may be booked inside focus blocks (Phase 9 M5). */
  secret: boolean;
  settings: SettingsRow;
  /** Phase 13 M2. */
  kind: EventKind;
  /**
   * Phase 13: the event's hosts, the owner first when listed. `[ownerId]` for one-host events; for
   * a COLLECTIVE (all must be free) or ROUND_ROBIN (any may take it) event its active hosts
   * (removed co-hosts left out). Empty: a multi-host event without hosts offers nothing.
   */
  hosts: readonly string[];
}

/** What the owner-wide rules stage needs (Phase 9 M5); dates are owner-local and inclusive. */
export interface SlotRuleSettings {
  timeZone: string;
  weekStart: WeekStart;
  pausedAt: Date | null;
  /** Active and valid (invalid stored JSON is skipped). */
  rules: GlobalRule[];
  vacations: { startDate: string; endDate: string }[];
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
  /** Phase 12: set on a GROUP session (its snapshot limit); null for every other booking. */
  seatLimit: number | null;
  seatsTaken: number;
}

/** A live durable hold (Phase 11 M1): exact time, no buffers of its own. */
export interface SlotHoldInterval {
  id: string;
  start: number;
  end: number;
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
  /** The owner's rules context, with vacations touching dates `from`…`to` (inclusive). */
  findRuleSettings: (ownerId: string, from: string, to: string) => Promise<SlotRuleSettings | null>;
  /** The owner's first active event type by position (the rules preview's sample event). */
  findDefaultEventType: (ownerId: string) => Promise<SlotEventType | null>;
  /**
   * Phase 11 M1: the owner's durable holds overlapping `range` that are active at `now`
   * (`released_at IS NULL AND expires_at > now`): expiry never waits for a job.
   */
  findActiveHolds: (ownerId: string, range: Interval, now: number) => Promise<SlotHoldInterval[]>;
  /**
   * Phase 13 M6: seats of the event's group sessions held for live waitlist offers, by start
   * (`except`: the claimer's own entry, whose seat is theirs).
   */
  findOfferedSeats: (
    eventTypeId: string,
    range: Interval,
    now: number,
    except?: string,
  ) => Promise<{ start: number; count: number }[]>;
}

const EVENT_SELECT = {
  id: true,
  ownerId: true,
  durations: true,
  defaultDuration: true,
  visibility: true,
  kind: true,
  owner: { select: { weekStart: true } },
  settings: { select: SETTINGS_FIELDS },
  hostAssignments: {
    where: { active: true, user: { deactivatedAt: null } },
    select: { userId: true },
    orderBy: [
      { createdAt: 'asc' },
      { userId: 'asc' },
    ] as Prisma.HostAssignmentOrderByWithRelationInput[],
  },
} as const;

interface EventRow {
  id: string;
  ownerId: string;
  durations: number[];
  defaultDuration: number;
  visibility: EventVisibility;
  kind: EventKind;
  owner: { weekStart: WeekStart };
  settings: Parameters<typeof settingsRowOf>[0] | null;
  hostAssignments: { userId: string }[];
}

/**
 * Phase 13: the active assigned hosts of a multi-host event, the owner first when listed (the
 * collective organizer; round robin's event zone). `[ownerId]` for every other kind.
 */
function hostsOf(row: EventRow): string[] {
  if (row.kind !== 'COLLECTIVE' && row.kind !== 'ROUND_ROBIN') return [row.ownerId];
  const ids = row.hostAssignments.map((host) => host.userId);
  return ids.includes(row.ownerId) ? [row.ownerId, ...ids.filter((id) => id !== row.ownerId)] : ids;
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
        secret: row.visibility === 'SECRET',
        settings: settingsRowOf(row.settings),
        kind: row.kind,
        hosts: hostsOf(row),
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
    // Hidden event types (Phase 11) are booked only through their link or poll, never by slug.
    findPublicEventType: async (username, slug) =>
      toSlotEventType(
        await prisma.eventType.findFirst({
          where: {
            slug,
            active: true,
            deletedAt: null,
            visibility: { not: 'HIDDEN' },
            // Multi-user: an unverified account has no public page yet.
            owner: { username, emailVerifiedAt: { not: null } },
          },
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
      // Phase 13 M1: every booking the user hosts, organizer or not.
      const rows = await prisma.booking.findMany({
        where: {
          ...hostedBy(hostId),
          status: { in: ['PENDING', 'CONFIRMED'] },
          startUtc: { lt: toDbInstant(range.end) },
          endUtc: { gt: toDbInstant(range.start) },
        },
        select: {
          id: true,
          startUtc: true,
          endUtc: true,
          eventTypeId: true,
          seatLimit: true,
          seatsTaken: true,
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
        seatLimit: row.seatLimit,
        seatsTaken: row.seatsTaken,
      }));
    },

    findDefaultEventType: async (ownerId) =>
      toSlotEventType(
        await prisma.eventType.findFirst({
          where: { ownerId, active: true, deletedAt: null, visibility: { not: 'HIDDEN' } },
          orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
          select: EVENT_SELECT,
        }),
      ),

    async findRuleSettings(ownerId, from, to) {
      const owner = await prisma.user.findUnique({
        where: { id: ownerId },
        select: {
          timeZone: true,
          weekStart: true,
          bookingsPausedAt: true,
          globalRules: {
            where: { active: true },
            select: { type: true, config: true },
            orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
          },
          vacationPeriods: {
            where: { startDate: { lte: fromIsoDate(to) }, endDate: { gte: fromIsoDate(from) } },
            select: { startDate: true, endDate: true },
            orderBy: { startDate: 'asc' },
          },
        },
      });
      if (owner === null) return null;
      return {
        timeZone: owner.timeZone,
        weekStart: owner.weekStart,
        pausedAt: owner.bookingsPausedAt,
        // Invalid stored JSON is skipped (the rules API logs it when listing).
        rules: owner.globalRules.flatMap((row) => parseStoredRule(row.type, row.config) ?? []),
        vacations: owner.vacationPeriods.map((row) => ({
          startDate: toIsoDate(row.startDate),
          endDate: toIsoDate(row.endDate),
        })),
      };
    },

    async findOfferedSeats(eventTypeId, range, now, except) {
      const rows = await prisma.waitlistEntry.groupBy({
        by: ['offeredSlotUtc'],
        where: {
          eventTypeId,
          status: 'OFFERED',
          offerExpiresAt: { gt: toDbInstant(now) },
          offeredSlotUtc: { gte: toDbInstant(range.start), lt: toDbInstant(range.end) },
          ...(except === undefined ? {} : { id: { not: except } }),
        },
        _count: { _all: true },
      });
      return rows.flatMap((row) =>
        row.offeredSlotUtc === null
          ? []
          : [{ start: fromDbInstant(row.offeredSlotUtc), count: row._count._all }],
      );
    },

    async findActiveHolds(ownerId, range, now) {
      const rows = await prisma.slotHold.findMany({
        where: {
          ownerId,
          releasedAt: null,
          expiresAt: { gt: toDbInstant(now) },
          startUtc: { lt: toDbInstant(range.end) },
          endUtc: { gt: toDbInstant(range.start) },
        },
        select: { id: true, startUtc: true, endUtc: true },
      });
      return rows.map((row) => ({
        id: row.id,
        start: fromDbInstant(row.startUtc),
        end: fromDbInstant(row.endUtc),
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
