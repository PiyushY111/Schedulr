import { fromIsoDate, toIsoDate } from '@scheduler/db';

import type { Database } from '../../lib/db';
import { translateDbError } from '../../lib/db-errors';
import type { Logger } from '../../lib/logger';

const VACATION_FIELDS = {
  id: true,
  startDate: true,
  endDate: true,
  message: true,
} as const;

/** Owner-local calendar dates (`YYYY-MM-DD`), both inclusive. */
export interface VacationView {
  id: string;
  startDate: string;
  endDate: string;
  message: string | null;
}

export interface NewVacation {
  startDate: string;
  endDate: string;
  message: string | null;
}

const viewOf = (row: { id: string; startDate: Date; endDate: Date; message: string | null }) => ({
  id: row.id,
  startDate: toIsoDate(row.startDate),
  endDate: toIsoDate(row.endDate),
  message: row.message,
});

/**
 * Vacation periods (Phase 9). Overlap is refused by the database's exclusion constraint, which
 * surfaces as 409 CONFLICT; an end before the start is a check violation (the schema rejects it
 * first).
 */
export function createVacationRepository(prisma: Database, logger?: Logger) {
  return {
    list: async (ownerId: string): Promise<VacationView[]> =>
      (
        await prisma.vacationPeriod.findMany({
          where: { ownerId },
          select: VACATION_FIELDS,
          orderBy: { startDate: 'asc' },
        })
      ).map(viewOf),

    /** Periods touching `[from, to]` (inclusive dates): what the slot engine must close. */
    overlapping: async (ownerId: string, from: string, to: string): Promise<VacationView[]> =>
      (
        await prisma.vacationPeriod.findMany({
          where: {
            ownerId,
            startDate: { lte: fromIsoDate(to) },
            endDate: { gte: fromIsoDate(from) },
          },
          select: VACATION_FIELDS,
          orderBy: { startDate: 'asc' },
        })
      ).map(viewOf),

    async create(ownerId: string, vacation: NewVacation): Promise<VacationView> {
      try {
        return viewOf(
          await prisma.vacationPeriod.create({
            data: {
              ownerId,
              startDate: fromIsoDate(vacation.startDate),
              endDate: fromIsoDate(vacation.endDate),
              message: vacation.message,
            },
            select: VACATION_FIELDS,
          }),
        );
      } catch (error) {
        throw translateDbError(error, logger);
      }
    },

    /** False when the period is not the owner's. */
    async remove(ownerId: string, id: string): Promise<boolean> {
      const { count } = await prisma.vacationPeriod.deleteMany({ where: { id, ownerId } });
      return count > 0;
    },
  };
}

export type VacationRepository = ReturnType<typeof createVacationRepository>;
