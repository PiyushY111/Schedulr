import type { HolidayCountry, HolidayProvider } from '@scheduler/integrations';
import { localDateOf, parseZone } from '@scheduler/scheduling';
import { holidayKeyPrefix, holidayOverrideKey } from '@scheduler/shared';
import type {
  HolidayImport,
  HolidayCountryChoice,
  HolidayImportResult,
  HolidayPreviewItem,
  HolidayQuery,
} from '@scheduler/shared';

import type { Clock } from '../../lib/clock';
import { fieldError, NotFoundError } from '../../lib/errors';
import { noInvalidation } from '../availability/invalidation';
import type { AvailabilityInvalidator } from '../availability/invalidation';

import type { HolidayRepository } from './holidays.repository';

export interface HolidayServiceDeps {
  holidays: HolidayRepository;
  provider: HolidayProvider;
  clock: Clock;
  /** Runs after every write: a holiday closes its whole day. */
  onAvailabilityChange?: AvailabilityInvalidator;
}

/**
 * Public holiday import (Phase 9 M6). Holidays become unavailable DateOverrides on the owner's
 * default (or chosen) schedule; a date with a manual override keeps it, and a re-import only
 * refreshes the rows the import owns. Dates are calendar dates in the schedule's zone.
 */
export function createHolidayService({
  holidays,
  provider,
  clock,
  onAvailabilityChange = noInvalidation,
}: HolidayServiceDeps) {
  const knownCountries = new Set(provider.countries().map((country) => country.code));

  const scheduleOf = async (ownerId: string, scheduleId: string | undefined) => {
    const schedule = await holidays.schedule(ownerId, scheduleId);
    if (schedule === null) throw new NotFoundError('Schedule not found');
    return schedule;
  };

  const holidaysOf = (country: string, year: number, part: 'body' | 'query') => {
    if (!knownCountries.has(country)) {
      throw fieldError(['country'], 'No holiday data for this country', part);
    }
    return provider.list(country, year);
  };

  return {
    countries: (): HolidayCountry[] => provider.countries(),

    /** The country the owner last imported (the import dialog's default), if any. */
    country: async (ownerId: string): Promise<HolidayCountryChoice> => ({
      country: await holidays.country(ownerId),
    }),

    async preview(ownerId: string, query: HolidayQuery): Promise<HolidayPreviewItem[]> {
      const list = holidaysOf(query.country, query.year, 'query');
      const schedule = await scheduleOf(ownerId, query.scheduleId);
      const year = String(query.year);
      const stored = new Map(
        (await holidays.overridesIn(schedule.id, `${year}-01-01`, `${year}-12-31`)).map((row) => [
          row.date,
          row,
        ]),
      );
      return list.map(({ key, date, name }) => {
        const existing = stored.get(date);
        return {
          key,
          date,
          name,
          imported:
            existing?.source === 'HOLIDAY' &&
            existing.holidayKey === holidayOverrideKey(query.country, key),
          keptManual: existing !== undefined && existing.source !== 'HOLIDAY',
        };
      });
    },

    async import(ownerId: string, input: HolidayImport): Promise<HolidayImportResult> {
      const list = holidaysOf(input.country, input.year, 'body');
      const known = new Set(list.map((item) => item.key));
      const unknown = input.keys?.findIndex((key) => !known.has(key)) ?? -1;
      if (unknown !== -1) throw fieldError(['keys', unknown], 'Unknown holiday');
      const schedule = await scheduleOf(ownerId, input.scheduleId);

      const wanted = input.keys === undefined ? null : new Set(input.keys);
      const chosen = list.filter((item) => wanted === null || wanted.has(item.key));
      // A past holiday closes nothing: leave history alone (as manual overrides do).
      const today = localDateOf(clock.now(), parseZone(schedule.timeZone));
      const rows = chosen
        .filter((item) => item.date >= today)
        .map((item) => ({
          date: item.date,
          holidayKey: holidayOverrideKey(input.country, item.key),
        }));

      const imported = await holidays.importRows(ownerId, schedule.id, input.country, rows);
      await onAvailabilityChange(ownerId);
      return { imported, skipped: chosen.length - imported };
    },

    /** Only rows the import wrote for that country and year; manual overrides stay. */
    async remove(ownerId: string, query: HolidayQuery): Promise<{ deleted: number }> {
      const deleted = await holidays.removeImported(
        ownerId,
        query.country,
        holidayKeyPrefix(query.country, query.year),
        query.scheduleId,
      );
      await onAvailabilityChange(ownerId);
      return { deleted };
    },
  };
}

export type HolidayService = ReturnType<typeof createHolidayService>;
