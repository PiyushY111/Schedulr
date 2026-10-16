import Holidays from 'date-holidays';

import type { Holiday, HolidayCountry, HolidayProvider, HolidayType } from './provider';

const COUNTRY = /^[A-Z]{2}$/;

const slugOf = (name: string) =>
  name
    .normalize('NFKD')
    .replaceAll(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, '-')
    .replaceAll(/^-|-$/g, '');

/**
 * `HolidayProvider` on the pinned `date-holidays` package. Its data changes between versions:
 * treat an upgrade as a data change (re-run the preview). Observances, school and optional days
 * are left out; the same date listed twice keeps its first name (one override per date).
 */
export function createDateHolidaysProvider(): HolidayProvider {
  const known = new Set(Object.keys(new Holidays().getCountries('en')));
  return {
    countries(): HolidayCountry[] {
      return Object.entries(new Holidays().getCountries('en'))
        .map(([code, name]) => ({ code, name }))
        .sort((a, b) => a.name.localeCompare(b.name));
    },

    list(country, year, { includeBank = false } = {}): Holiday[] {
      const code = country.toUpperCase();
      if (!COUNTRY.test(code) || !known.has(code)) return [];
      const holidays = new Holidays(code);
      const wanted = new Set<HolidayType>(includeBank ? ['public', 'bank'] : ['public']);
      const seen = new Set<string>();
      const result: Holiday[] = [];
      for (const holiday of holidays.getHolidays(year, 'en')) {
        const type = holiday.type as HolidayType;
        const date = holiday.date.slice(0, 10);
        if (!wanted.has(type) || seen.has(date)) continue;
        seen.add(date);
        result.push({ key: `${date}:${slugOf(holiday.name)}`, date, name: holiday.name, type });
      }
      return result.sort((a, b) => a.date.localeCompare(b.date));
    },
  };
}
