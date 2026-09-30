import { DateTime } from 'luxon';

import { InvalidDateError } from './errors';
import type { EpochMs, IanaZone, LocalDate } from './types';

/** RFC 3339 with seconds and an explicit zone (`Z` or `±hh:mm`). */
const RFC_3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;

/** API boundary only: `2026-10-05T13:00:00Z` (always `Z`, never milliseconds). */
export const toIsoUtc = (instant: EpochMs): string =>
  new Date(instant).toISOString().replace(/\.\d{3}Z$/, 'Z');

/** API boundary only: parses an RFC 3339 instant; strings without a zone are refused. */
export function fromIsoUtc(value: string): EpochMs {
  const parsed = RFC_3339.test(value) ? DateTime.fromISO(value, { setZone: true }) : undefined;
  if (!parsed?.isValid) throw new InvalidDateError(value, 'an RFC 3339 instant with a zone');
  return parsed.toMillis();
}

/** ICU puts a narrow no-break space before AM/PM; plain spaces are easier to read back and test. */
const tidy = (text: string) => text.replace(/[\u202f\u00a0]/g, ' ');

/** A slot's start as a wall-clock time in `zone`: `9:00 AM` (12 h) or `18:30` (24 h). */
export function formatSlotTime(
  iso: string,
  zone: IanaZone,
  hour12: boolean,
  locale = 'en-US',
): string {
  const format = new Intl.DateTimeFormat(locale, {
    timeZone: zone,
    hour: hour12 ? 'numeric' : '2-digit',
    minute: '2-digit',
    hourCycle: hour12 ? 'h12' : 'h23',
  });
  return tidy(format.format(fromIsoUtc(iso)));
}

/**
 * A column heading for a date (`Mon, Oct 5`). The date already belongs to the chosen zone, so it
 * is formatted in UTC, where it cannot shift.
 */
export function formatDayHeading(date: LocalDate, locale = 'en-US'): string {
  const format = new Intl.DateTimeFormat(locale, {
    timeZone: 'UTC',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
  return tidy(format.format(new Date(`${date}T00:00:00Z`)));
}
