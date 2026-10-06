import type { Logger } from 'pino';

import type { SendEmail } from '@scheduler/email-engine';
import type { HolidayProvider } from '@scheduler/integrations';
import { localDateOf, parseZone } from '@scheduler/scheduling';
import { holidayOverrideKey } from '@scheduler/shared';

import type { Clock } from '../../lib/clock';

import type { HolidayOwner, HolidayRow } from './holidays-yearly.repository';

export type { HolidayOwner } from './holidays-yearly.repository';

const UTC = parseZone('UTC');

export interface HolidaysYearlyDeps {
  owners: () => Promise<HolidayOwner[]>;
  /** Idempotent; dates with a manual override are left alone. @returns rows written */
  importRows: (scheduleId: string, rows: readonly HolidayRow[]) => Promise<number>;
  provider: HolidayProvider;
  invalidate: (ownerId: string) => Promise<unknown>;
  sendEmail: SendEmail;
  clock: Clock;
  webUrl: string;
  logger: Pick<Logger, 'info' | 'warn'>;
}

export interface HolidaysYearlyResult {
  year: number;
  owners: number;
  imported: number;
  failed: number;
}

/**
 * Phase 9 M6 `maintenance:holidays-yearly` (1 December, 04:00 UTC): imports next year's public
 * holidays for every owner with a country and asks them to review. Safe to retry: the import is
 * idempotent and the email is deduped per owner, country and year. One owner failing does not
 * stop the others; the job then fails so BullMQ retries.
 */
export function createHolidaysYearly(deps: HolidaysYearlyDeps) {
  const countryNames = new Map(deps.provider.countries().map((c) => [c.code, c.name]));

  const notify = async (owner: HolidayOwner, year: number, imported: number) => {
    try {
      await deps.sendEmail({
        template: 'account.holidays-review',
        to: { email: owner.email, name: owner.name },
        category: 'ACCOUNT',
        dedupeKey: `holidays:${owner.id}:${owner.country}:${String(year)}`,
        data: {
          name: owner.name,
          countryName: countryNames.get(owner.country) ?? owner.country,
          year,
          imported,
          reviewUrl: `${deps.webUrl}/app/availability?holidays=${owner.country}&year=${String(year)}`,
        },
      });
    } catch (error) {
      // The holidays are stored; the owner sees them on the availability page anyway.
      deps.logger.warn(
        { err: error, ownerId: owner.id },
        'Could not queue the holiday review email',
      );
    }
  };

  const importFor = async (owner: HolidayOwner, year: number): Promise<number> => {
    if (owner.scheduleId === null) return 0;
    const rows = deps.provider.list(owner.country, year).map((holiday) => ({
      date: holiday.date,
      holidayKey: holidayOverrideKey(owner.country, holiday.key),
    }));
    const imported = await deps.importRows(owner.scheduleId, rows);
    if (imported === 0) return 0;
    await deps.invalidate(owner.id);
    await notify(owner, year, imported);
    return imported;
  };

  return async (): Promise<HolidaysYearlyResult> => {
    // The cron fires on 1 December UTC: "next year" is the UTC year after it.
    const year = Number(localDateOf(deps.clock.now(), UTC).slice(0, 4)) + 1;
    const owners = await deps.owners();
    let imported = 0;
    let failed = 0;
    for (const owner of owners) {
      try {
        imported += await importFor(owner, year);
      } catch (error) {
        failed += 1;
        deps.logger.warn({ err: error, ownerId: owner.id, year }, 'Holiday import failed');
      }
    }
    deps.logger.info({ year, owners: owners.length, imported, failed }, 'Yearly holiday import');
    if (failed > 0) {
      throw new Error(
        `Holiday import failed for ${String(failed)} of ${String(owners.length)} owners`,
      );
    }
    return { year, owners: owners.length, imported, failed };
  };
}
