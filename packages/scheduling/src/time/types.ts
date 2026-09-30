/** A UTC instant in epoch milliseconds. Every engine instant is one of these. */
export type EpochMs = number;
/** A validated IANA zone name (see `parseZone`). */
export type IanaZone = string & { readonly __brand: 'IanaZone' };
/** A calendar date with no zone, `YYYY-MM-DD` (see `parseLocalDate`). */
export type LocalDate = string & { readonly __brand: 'LocalDate' };
/** Minutes after local midnight, 0–1440 (1440 = 24:00, the end of the day). */
export type MinuteOfDay = number;
/** ISO weekday: Monday = 1 … Sunday = 7. */
export type Weekday = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export const MINUTE_MS = 60_000;
export const HOUR_MS = 60 * MINUTE_MS;
export const DAY_MS = 24 * HOUR_MS;
export const MINUTES_PER_DAY = 1440;
