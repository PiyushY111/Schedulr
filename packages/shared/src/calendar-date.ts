/**
 * Wall-clock calendar dates as `YYYY-MM-DD` strings. Arithmetic runs on UTC midnights, so the
 * machine's own time zone never shifts a date.
 */
const MS_PER_DAY = 86_400_000;

const toDayNumber = (isoDate: string) => Date.parse(`${isoDate}T00:00:00Z`) / MS_PER_DAY;
const fromDayNumber = (day: number) => new Date(day * MS_PER_DAY).toISOString().slice(0, 10);

/** Today's date on the wall clock of `timeZone`. */
export function todayIn(timeZone: string, now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

export const addDays = (isoDate: string, days: number): string =>
  fromDayNumber(toDayNumber(isoDate) + days);

/** Whole days from `from` to `to` (negative when `to` is earlier). */
export const daysBetween = (from: string, to: string): number =>
  toDayNumber(to) - toDayNumber(from);

/** ISO weekday: 1 (Mon) … 7 (Sun). */
export function isoWeekday(isoDate: string): number {
  const day = new Date(`${isoDate}T00:00:00Z`).getUTCDay();
  return day === 0 ? 7 : day;
}
