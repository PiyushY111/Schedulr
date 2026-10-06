import { fromIsoDate, toIsoDate, upsertHolidayOverrides } from '@scheduler/db';
import type { HolidayOverrideRow, OverrideSource } from '@scheduler/db';

import type { Database } from '../../lib/db';
import { translateDbError } from '../../lib/db-errors';
import type { Logger } from '../../lib/logger';

export interface HolidaySchedule {
  id: string;
  timeZone: string;
}

export interface StoredOverride {
  date: string;
  source: OverrideSource;
  holidayKey: string | null;
}

/** Holiday closures (Phase 9 M6): unavailable DateOverrides with `source = HOLIDAY`. */
export interface HolidayRepository {
  /** `User.holidayCountry`: the country of the last import (the yearly job re-imports it). */
  country(ownerId: string): Promise<string | null>;
  /** The owner's chosen schedule, or their default one; null when there is none (or not theirs). */
  schedule(ownerId: string, scheduleId?: string): Promise<HolidaySchedule | null>;
  /** Every override on `scheduleId` from `from` to `to` (inclusive dates). */
  overridesIn(scheduleId: string, from: string, to: string): Promise<StoredOverride[]>;
  /**
   * Writes the closures and remembers `country` for the yearly job, in one transaction.
   * @returns rows written (dates a manual override owns are left alone, and not counted)
   */
  importRows(
    ownerId: string,
    scheduleId: string,
    country: string,
    rows: readonly HolidayOverrideRow[],
  ): Promise<number>;
  /**
   * Removes the owner's holiday rows whose key starts with `prefix` (never a manual override),
   * on one schedule or on all of them. Forgets `country` once none of its holidays remain.
   */
  removeImported(
    ownerId: string,
    country: string,
    prefix: string,
    scheduleId?: string,
  ): Promise<number>;
}

export function createHolidayRepository(prisma: Database, logger?: Logger): HolidayRepository {
  return {
    async country(ownerId) {
      const row = await prisma.user.findUnique({
        where: { id: ownerId },
        select: { holidayCountry: true },
      });
      return row?.holidayCountry ?? null;
    },

    async schedule(ownerId, scheduleId) {
      return prisma.schedule.findFirst({
        where:
          scheduleId === undefined ? { ownerId, isDefault: true } : { id: scheduleId, ownerId },
        select: { id: true, timeZone: true },
      });
    },

    async overridesIn(scheduleId, from, to) {
      const rows = await prisma.dateOverride.findMany({
        where: { scheduleId, date: { gte: fromIsoDate(from), lte: fromIsoDate(to) } },
        select: { date: true, source: true, holidayKey: true },
        orderBy: { date: 'asc' },
      });
      return rows.map((row) => ({ ...row, date: toIsoDate(row.date) }));
    },

    async importRows(ownerId, scheduleId, country, rows) {
      try {
        return await prisma.$transaction(async (tx) => {
          const written = await upsertHolidayOverrides(tx, scheduleId, rows);
          await tx.user.update({ where: { id: ownerId }, data: { holidayCountry: country } });
          return written;
        });
      } catch (error) {
        throw translateDbError(error, logger);
      }
    },

    async removeImported(ownerId, country, prefix, scheduleId) {
      return prisma.$transaction(async (tx) => {
        const { count } = await tx.dateOverride.deleteMany({
          where: {
            source: 'HOLIDAY',
            holidayKey: { startsWith: prefix },
            schedule: { ownerId, ...(scheduleId === undefined ? {} : { id: scheduleId }) },
          },
        });
        const remaining = await tx.dateOverride.count({
          where: {
            source: 'HOLIDAY',
            holidayKey: { startsWith: `${country}:` },
            schedule: { ownerId },
          },
        });
        if (remaining === 0) {
          // Nothing of this country is left: the yearly job stops importing it.
          await tx.user.updateMany({
            where: { id: ownerId, holidayCountry: country },
            data: { holidayCountry: null },
          });
        }
        return count;
      });
    },
  };
}
