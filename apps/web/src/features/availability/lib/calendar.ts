import { addDays, isoWeekday } from '@scheduler/shared';

/** `YYYY-MM` of a date. */
export const monthOf = (isoDate: string) => isoDate.slice(0, 7);

export function shiftMonth(month: string, delta: number): string {
  const [year = 0, index = 1] = month.split('-').map(Number);
  const total = year * 12 + (index - 1) + delta;
  return `${String(Math.floor(total / 12))}-${String((total % 12) + 1).padStart(2, '0')}`;
}

/** The month as weeks (rows of 7), padded with null before the 1st and after the last day. */
export function monthGrid(month: string, weekStart: 'MONDAY' | 'SUNDAY'): (string | null)[][] {
  const first = `${month}-01`;
  const days: string[] = [];
  for (let date = first; monthOf(date) === month; date = addDays(date, 1)) days.push(date);
  const offset = weekStart === 'SUNDAY' ? isoWeekday(first) % 7 : isoWeekday(first) - 1;
  const cells = [...Array<null>(offset).fill(null), ...days];
  const padded = [...cells, ...Array<null>((7 - (cells.length % 7)) % 7).fill(null)];
  return Array.from({ length: padded.length / 7 }, (_, row) => padded.slice(row * 7, row * 7 + 7));
}

export function longDate(isoDate: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${isoDate}T00:00:00Z`));
}

export function monthTitle(month: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${month}-01T00:00:00Z`));
}

/** Every date from `a` to `b` inclusive, either order. */
export function datesBetween(a: string, b: string): string[] {
  const [from, to] = a <= b ? [a, b] : [b, a];
  const dates: string[] = [];
  for (let date = from; date <= to; date = addDays(date, 1)) dates.push(date);
  return dates;
}
