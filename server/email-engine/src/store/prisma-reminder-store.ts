import type { Prisma, PrismaClient } from '@scheduler/db';
import { toDbInstant } from '@scheduler/scheduling/time';

import type { ReminderBooking } from '../reminders/plan-reminders';
import type { ReminderStore, ScheduledReminder } from '../reminders/reminder-scheduler';

/** Event types without a settings row get the column defaults (Phase 7 D9). */
const DEFAULT_SETTINGS = { offsetsMin: [1440, 60], invitee: true, owner: true };

const bookingSelect = {
  id: true,
  startUtc: true,
  endUtc: true,
  status: true,
  eventType: {
    select: {
      settings: {
        select: {
          reminderOffsetsMin: true,
          remindInvitee: true,
          remindOwner: true,
          followUpEnabled: true,
          followUpOffsetMin: true,
        },
      },
    },
  },
} as const satisfies Prisma.BookingSelect;

function toBooking(
  row: Prisma.BookingGetPayload<{ select: typeof bookingSelect }>,
): ReminderBooking {
  const settings = row.eventType.settings;
  return {
    bookingId: row.id,
    startUtc: row.startUtc.getTime(),
    endUtc: row.endUtc.getTime(),
    status: row.status,
    followUp:
      settings === null
        ? undefined
        : { enabled: settings.followUpEnabled, offsetMin: settings.followUpOffsetMin },
    settings:
      settings === null
        ? DEFAULT_SETTINGS
        : {
            offsetsMin: settings.reminderOffsetsMin,
            invitee: settings.remindInvitee,
            owner: settings.remindOwner,
          },
  };
}

const scheduledSelect = { id: true, jobId: true, bookingId: true, runAt: true } as const;
const toScheduled = (row: {
  id: string;
  jobId: string;
  bookingId: string;
  runAt: Date;
}): ScheduledReminder => ({
  ...row,
  runAt: row.runAt.getTime(),
});

/** ReminderStore over Prisma (Phase 7 D2: wired only by composition roots). */
export function createPrismaReminderStore(prisma: PrismaClient): ReminderStore {
  return {
    async loadBooking(bookingId) {
      const row = await prisma.booking.findUnique({
        where: { id: bookingId },
        select: bookingSelect,
      });
      return row === null ? null : toBooking(row);
    },

    async insertScheduled(rows) {
      if (rows.length === 0) return;
      await prisma.scheduledJob.createMany({
        data: rows.map(({ bookingId, jobId, audience, offsetMinutes, runAt, followUp }) => ({
          bookingId,
          jobId,
          type: followUp
            ? 'FOLLOW_UP'
            : audience === 'owner'
              ? 'REMINDER_OWNER'
              : 'REMINDER_INVITEE',
          offsetMinutes,
          runAt: toDbInstant(runAt),
        })),
        skipDuplicates: true,
      });
    },

    async markStatus(jobIds, status, at) {
      if (jobIds.length === 0) return 0;
      // updateMany skips @updatedAt: set it here.
      const { count } = await prisma.scheduledJob.updateMany({
        where: { jobId: { in: [...jobIds] }, status: 'SCHEDULED' },
        data: { status, updatedAt: toDbInstant(at) },
      });
      return count;
    },

    async scheduledForBooking(bookingId) {
      const rows = await prisma.scheduledJob.findMany({
        where: { bookingId, status: 'SCHEDULED' },
        select: scheduledSelect,
      });
      return rows.map(toScheduled);
    },

    async scheduledPage(afterId, limit) {
      const rows = await prisma.scheduledJob.findMany({
        where: { status: 'SCHEDULED', ...(afterId === null ? {} : { id: { gt: afterId } }) },
        orderBy: { id: 'asc' },
        take: limit,
        select: scheduledSelect,
      });
      return rows.map(toScheduled);
    },

    async upcomingBookings(now, afterId, limit) {
      const rows = await prisma.booking.findMany({
        where: {
          status: 'CONFIRMED',
          startUtc: { gt: toDbInstant(now) },
          ...(afterId === null ? {} : { id: { gt: afterId } }),
        },
        orderBy: { id: 'asc' },
        take: limit,
        select: bookingSelect,
      });
      return rows.map(toBooking);
    },
  };
}
