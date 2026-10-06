import { z } from 'zod';

/** ISO 3166-1 alpha-2, accepted in any case and stored upper case. */
export const countryCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{2}$/, 'Choose a country');

/**
 * A holiday's DateOverride key: the country plus the provider's `YYYY-MM-DD:<slug>` key, e.g.
 * `IN:2027-01-26:republic-day`. Marks rows the import owns (and only those).
 */
export const holidayOverrideKey = (country: string, key: string): string =>
  `${country.toUpperCase()}:${key}`;

/** The key prefix of one country's holidays in one year (`IN:2027-`). */
export const holidayKeyPrefix = (country: string, year: number): string =>
  `${country.toUpperCase()}:${String(year)}-`;

export const HOLIDAY_YEAR_MIN = 2000;
export const HOLIDAY_YEAR_MAX = 2100;
/** One import covers a country's year: well under this many holidays. */
export const MAX_HOLIDAY_KEYS = 100;

const year = z.coerce
  .number()
  .int()
  .min(HOLIDAY_YEAR_MIN, 'Choose a year')
  .max(HOLIDAY_YEAR_MAX, 'Choose a year');

/** `GET /holidays/preview?country&year[&scheduleId]` and `DELETE /holidays?country&year`. */
export const holidayQuerySchema = z.strictObject({
  country: countryCodeSchema,
  year,
  scheduleId: z.uuid('Choose a schedule').optional(),
});

/** `POST /holidays/import`: all public holidays of the year, or only `keys`. */
export const holidayImportSchema = z.strictObject({
  country: countryCodeSchema,
  year: z.number().int().min(HOLIDAY_YEAR_MIN).max(HOLIDAY_YEAR_MAX),
  scheduleId: z.uuid('Choose a schedule').optional(),
  keys: z
    .array(z.string().min(1).max(200))
    .min(1, 'Choose at least one holiday')
    .max(MAX_HOLIDAY_KEYS)
    .optional(),
});

export type HolidayQuery = z.infer<typeof holidayQuerySchema>;
export type HolidayImport = z.infer<typeof holidayImportSchema>;

/** `GET /holidays/country`: the last imported country (`User.holidayCountry`). */
export interface HolidayCountryChoice {
  country: string | null;
}

/** `GET /holidays/countries`: one entry per country with holiday data. */
export interface HolidayCountryOption {
  code: string;
  name: string;
}

export interface HolidayPreviewItem {
  key: string;
  date: string;
  name: string;
  /** Already imported on this schedule. */
  imported: boolean;
  /** A manual override owns this date: importing leaves it alone. */
  keptManual: boolean;
}

export interface HolidayImportResult {
  imported: number;
  /** Dates left alone (a manual override owns them, or they are in the past). */
  skipped: number;
}
