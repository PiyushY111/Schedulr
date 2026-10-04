import { fromIsoDate, toIsoDate } from '@scheduler/db';
import type { OverrideSource, Prisma } from '@scheduler/db';
import type { OverrideView } from '@scheduler/shared';

import type { Database } from '../../lib/db';
import { translateDbError } from '../../lib/db-errors';
import type { Logger } from '../../lib/logger';

export type OverrideRecord = OverrideView;

export interface OverrideValue {
  unavailable: boolean;
  ranges: { startMinute: number; endMinute: number }[];
}

/** Scoped by owner through the schedule; a schedule of someone else behaves as missing (null). */
export interface OverrideRepository {
  scheduleTimeZone(ownerId: string, scheduleId: string): Promise<string | null>;
  /** Both ends inclusive, sorted by date. */
  list(
    ownerId: string,
    scheduleId: string,
    from: string,
    to: string,
  ): Promise<OverrideRecord[] | null>;
  /** Sets `value` on every date in one transaction; edited rows become MANUAL. */
  upsertMany(
    ownerId: string,
    scheduleId: string,
    dates: readonly string[],
    value: OverrideValue,
  ): Promise<OverrideRecord[] | null>;
  deleteOne(ownerId: string, scheduleId: string, overrideId: string): Promise<boolean>;
  deleteByDates(
    ownerId: string,
    scheduleId: string,
    dates: readonly string[],
  ): Promise<number | null>;
}

const OVERRIDE_FIELDS = {
  id: true,
  date: true,
  unavailable: true,
  ranges: true,
  source: true,
} as const satisfies Prisma.DateOverrideSelect;

interface Row {
  id: string;
  date: Date;
  unavailable: boolean;
  ranges: Prisma.JsonValue;
  source: OverrideSource;
}

/** `ranges` is written only by this repository (normalised, and checked by the database). */
const recordOf = ({ date, ranges, ...row }: Row): OverrideRecord => ({
  ...row,
  date: toIsoDate(date),
  ranges: ranges as OverrideValue['ranges'],
});

export function createOverrideRepository(prisma: Database, logger?: Logger): OverrideRepository {
  const ownsSchedule = async (tx: Prisma.TransactionClient, ownerId: string, scheduleId: string) =>
    (await tx.schedule.count({ where: { id: scheduleId, ownerId } })) > 0;

  return {
    scheduleTimeZone: async (ownerId, scheduleId) =>
      (
        await prisma.schedule.findFirst({
          where: { id: scheduleId, ownerId },
          select: { timeZone: true },
        })
      )?.timeZone ?? null,

    async list(ownerId, scheduleId, from, to) {
      if (!(await ownsSchedule(prisma, ownerId, scheduleId))) return null;
      const rows = await prisma.dateOverride.findMany({
        where: { scheduleId, date: { gte: fromIsoDate(from), lte: fromIsoDate(to) } },
        select: OVERRIDE_FIELDS,
        orderBy: { date: 'asc' },
      });
      return rows.map(recordOf);
    },

    async upsertMany(ownerId, scheduleId, dates, { unavailable, ranges }) {
      try {
        return await prisma.$transaction(async (tx) => {
          if (!(await ownsSchedule(tx, ownerId, scheduleId))) return null;
          // A manual edit takes the date over from the holiday import (Phase 9: clears its key).
          const data = { unavailable, ranges, source: 'MANUAL' as const, holidayKey: null };
          const rows = [];
          // ≤ 60 dates: one upsert each keeps the unique (schedule, date) the single source of truth.
          for (const date of [...dates].sort()) {
            rows.push(
              await tx.dateOverride.upsert({
                where: { scheduleId_date: { scheduleId, date: fromIsoDate(date) } },
                create: { ...data, scheduleId, date: fromIsoDate(date) },
                update: data,
                select: OVERRIDE_FIELDS,
              }),
            );
          }
          return rows.map(recordOf);
        });
      } catch (error) {
        throw translateDbError(error, logger);
      }
    },

    async deleteOne(ownerId, scheduleId, overrideId) {
      const { count } = await prisma.dateOverride.deleteMany({
        where: { id: overrideId, scheduleId, schedule: { ownerId } },
      });
      return count > 0;
    },

    async deleteByDates(ownerId, scheduleId, dates) {
      if (!(await ownsSchedule(prisma, ownerId, scheduleId))) return null;
      const { count } = await prisma.dateOverride.deleteMany({
        where: { scheduleId, date: { in: dates.map(fromIsoDate) } },
      });
      return count;
    },
  };
}
