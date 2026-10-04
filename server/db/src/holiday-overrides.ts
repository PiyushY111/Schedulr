import type { Prisma, PrismaClient } from './generated/prisma/client';

type Client = PrismaClient | Prisma.TransactionClient;

export interface HolidayOverrideRow {
  /** Calendar date `YYYY-MM-DD` in the schedule's zone. */
  date: string;
  /** `{country}:{date}:{slug}`, e.g. `IN:2027-01-26:republic-day`. */
  holidayKey: string;
}

/** The key prefix of one country's holidays in one year (`IN:2027-`). */
export const holidayKeyPrefix = (country: string, year: number): string =>
  `${country.toUpperCase()}:${String(year)}-`;

/**
 * Phase 9 M6: writes holiday closures as unavailable DateOverrides. Idempotent (one row per
 * schedule and date), and a date that already has a manual or quick-block override is left
 * alone: the conflict update only touches rows the import itself owns.
 * @returns rows inserted or refreshed (dates kept by a manual override are not counted)
 */
export async function upsertHolidayOverrides(
  prisma: Client,
  scheduleId: string,
  rows: readonly HolidayOverrideRow[],
): Promise<number> {
  if (rows.length === 0) return 0;
  return prisma.$executeRaw`
    INSERT INTO "date_overrides"
      ("id", "schedule_id", "date", "unavailable", "ranges", "source", "holiday_key", "updated_at")
    SELECT gen_random_uuid(), ${scheduleId}::uuid, d."date"::date, true, '[]'::jsonb,
           'HOLIDAY'::"override_source", d."key", now()
    FROM unnest(${rows.map((row) => row.date)}::text[], ${rows.map((row) => row.holidayKey)}::text[])
      AS d("date", "key")
    ON CONFLICT ("schedule_id", "date") DO UPDATE
      SET "holiday_key" = EXCLUDED."holiday_key",
          "unavailable" = true,
          "ranges" = '[]'::jsonb,
          "updated_at" = now()
      WHERE "date_overrides"."source" = 'HOLIDAY'`;
}
