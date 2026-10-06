import { upsertHolidayOverrides } from '@scheduler/db';

import type { Database } from '../../lib/db';

/** An owner whose last holiday import named a country (`User.holidayCountry`). */
export interface HolidayOwner {
  id: string;
  name: string;
  email: string;
  country: string;
  /** The default schedule; null when the owner has none. */
  scheduleId: string | null;
}

/** One closure to write: an owner-local date and its `holidayOverrideKey`. */
export interface HolidayRow {
  date: string;
  holidayKey: string;
}

/** Prisma side of `maintenance:holidays-yearly`. */
export function createHolidaysYearlyRepository(prisma: Database) {
  return {
    async owners(): Promise<HolidayOwner[]> {
      const rows = await prisma.user.findMany({
        where: { holidayCountry: { not: null } },
        select: {
          id: true,
          name: true,
          email: true,
          holidayCountry: true,
          schedules: { where: { isDefault: true }, select: { id: true }, take: 1 },
        },
      });
      return rows.map((row) => ({
        id: row.id,
        name: row.name,
        email: row.email,
        country: row.holidayCountry ?? '',
        scheduleId: row.schedules[0]?.id ?? null,
      }));
    },

    importRows: (scheduleId: string, rows: readonly HolidayRow[]) =>
      upsertHolidayOverrides(prisma, scheduleId, rows),
  };
}
