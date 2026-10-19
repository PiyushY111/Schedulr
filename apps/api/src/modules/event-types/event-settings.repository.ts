import { fromIsoDate, toIsoDate } from '@scheduler/db';
import type { EventKind, EventTypeSettings, Prisma } from '@scheduler/db';
import type { SettingsRow } from '@scheduler/shared';

import type { Database } from '../../lib/db';
import { translateDbError } from '../../lib/db-errors';
import type { Logger } from '../../lib/logger';

import { LISTED } from './listed';

/** Every settings column except the key and bookkeeping. */
export const SETTINGS_FIELDS = {
  bufferBeforeMin: true,
  bufferAfterMin: true,
  minNoticeMin: true,
  windowType: true,
  windowRollingDays: true,
  windowBusinessDays: true,
  windowStartDate: true,
  windowEndDate: true,
  slotStepMin: true,
  dailyLimit: true,
  weeklyLimit: true,
  scheduleId: true,
  allowGuests: true,
  maxGuests: true,
  redirectUrl: true,
  timeZoneMode: true,
  fixedTimeZone: true,
  rescheduleMinNoticeMin: true,
  cancelMinNoticeMin: true,
  maxReschedules: true,
  reminderOffsetsMin: true,
  remindInvitee: true,
  remindOwner: true,
  followUpEnabled: true,
  followUpOffsetMin: true,
  feedbackMode: true,
  feedbackUrl: true,
  seatLimit: true,
  showAttendees: true,
  requiresApproval: true,
  approvalExpiryHours: true,
  recurringEnabled: true,
  recurringFreqs: true,
  recurringMaxCount: true,
  waitlistEnabled: true,
  waitlistMaxEntries: true,
} as const satisfies Prisma.EventTypeSettingsSelect;

type SettingsColumns = Omit<EventTypeSettings, 'eventTypeId' | 'updatedAt'>;

/** `@db.Date` columns come back as UTC midnight; `toIsoDate` reads them without zone drift. */
export function settingsRowOf({
  windowStartDate,
  windowEndDate,
  ...row
}: SettingsColumns): SettingsRow {
  return {
    ...row,
    windowStartDate: windowStartDate === null ? null : toIsoDate(windowStartDate),
    windowEndDate: windowEndDate === null ? null : toIsoDate(windowEndDate),
  };
}

export function settingsColumnsOf({
  windowStartDate,
  windowEndDate,
  ...row
}: SettingsRow): SettingsColumns {
  return {
    ...row,
    windowStartDate: windowStartDate === null ? null : fromIsoDate(windowStartDate),
    windowEndDate: windowEndDate === null ? null : fromIsoDate(windowEndDate),
  };
}

// Hidden (Phase 11) event types are configured through their one-off meeting or poll.
const LIVE = LISTED;

export interface SettingsContext {
  settings: SettingsRow;
  ownerTimeZone: string;
  /** Phase 12: a group event offers exactly one. */
  durations: number[];
  /** Phase 13: multi-host events cannot have seats. */
  kind: EventKind;
}

/** Scoped by owner; a deleted event type has no settings to read or write. */
export interface EventSettingsRepository {
  find(ownerId: string, eventTypeId: string): Promise<SettingsContext | null>;
  replace(ownerId: string, eventTypeId: string, row: SettingsRow): Promise<SettingsRow | null>;
  scheduleExists(ownerId: string, scheduleId: string): Promise<boolean>;
}

export function createEventSettingsRepository(
  prisma: Database,
  logger?: Logger,
): EventSettingsRepository {
  return {
    async find(ownerId, eventTypeId) {
      const found = await prisma.eventType.findFirst({
        where: { id: eventTypeId, ownerId, ...LIVE },
        select: {
          durations: true,
          kind: true,
          settings: { select: SETTINGS_FIELDS },
          owner: { select: { timeZone: true } },
        },
      });
      const settings = found?.settings;
      if (found === null || settings === null || settings === undefined) return null;
      return {
        settings: settingsRowOf(settings),
        ownerTimeZone: found.owner.timeZone,
        durations: found.durations,
        kind: found.kind,
      };
    },

    /** Phase 12: the event's kind follows the seats in the same transaction. */
    async replace(ownerId, eventTypeId, row) {
      try {
        return await prisma.$transaction(async (tx) => {
          const { count } = await tx.eventTypeSettings.updateMany({
            where: { eventTypeId, eventType: { ownerId, ...LIVE } },
            data: settingsColumnsOf(row),
          });
          if (count === 0) return null;
          // Phase 13: multi-host kinds are set by the hosts endpoint, never by seats.
          await tx.eventType.updateMany({
            where: { id: eventTypeId, kind: { in: ['ONE_ON_ONE', 'GROUP'] } },
            data: { kind: row.seatLimit === null ? 'ONE_ON_ONE' : 'GROUP' },
          });
          const saved = await tx.eventTypeSettings.findUniqueOrThrow({
            where: { eventTypeId },
            select: SETTINGS_FIELDS,
          });
          return settingsRowOf(saved);
        });
      } catch (error) {
        throw translateDbError(error, logger);
      }
    },

    scheduleExists: async (ownerId, scheduleId) =>
      (await prisma.schedule.count({ where: { id: scheduleId, ownerId } })) > 0,
  };
}
