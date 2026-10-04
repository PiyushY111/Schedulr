/** Phase 9 M6: public holidays by country and year (decision D1: offline data, no API). */
export type HolidayType = 'public' | 'bank';

export interface Holiday {
  /** Stable within a country: `YYYY-MM-DD:<slug of the name>`. */
  key: string;
  /** Calendar date (owner-local, like a DateOverride): never converted to a UTC instant. */
  date: string;
  name: string;
  type: HolidayType;
}

export interface HolidayCountry {
  /** ISO 3166-1 alpha-2, upper case. */
  code: string;
  name: string;
}

export interface HolidayListOptions {
  /** Also list bank holidays (off by default: only public holidays close a day). */
  includeBank?: boolean;
}

export interface HolidayProvider {
  countries(): HolidayCountry[];
  /** Sorted by date; empty for an unknown country. */
  list(country: string, year: number, options?: HolidayListOptions): Holiday[];
}
