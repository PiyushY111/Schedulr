import { formatSlotTime, fromIsoUtc, localDateOf, parseZone } from '@scheduler/scheduling/time';
import type { EpochMs, IanaZone } from '@scheduler/scheduling/time';

export type TimeFormat = 'H12' | 'H24';

export interface MeetingTimeOptions {
  timeFormat?: TimeFormat;
  /** BCP 47; Phase 15 adds more languages. */
  locale?: string;
}

const DEFAULT_LOCALE = 'en-GB';
const MINUTES_PER_HOUR = 60;
const MINUTES_PER_DAY = 1440;

/** ICU puts narrow no-break spaces in some formats; plain spaces read better in plain text. */
const tidy = (text: string) => text.replace(/[\u202f\u00a0]/g, ' ');

/** `Tue, 6 Oct 2026`: the local date of `instant` in `zone`. */
function formatLongDate(instant: EpochMs, zone: IanaZone, locale: string): string {
  const format = new Intl.DateTimeFormat(locale, {
    timeZone: zone,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  return tidy(format.format(instant));
}

/** `India Standard Time`, `Eastern Daylight Time`: the name in force at `instant`. */
function zoneName(zone: IanaZone, instant: EpochMs, locale: string): string {
  const parts = new Intl.DateTimeFormat(locale, {
    timeZone: zone,
    timeZoneName: 'long',
  }).formatToParts(instant);
  return parts.find((part) => part.type === 'timeZoneName')?.value ?? zone;
}

export interface MeetingParts {
  /** `Tue, 6 Oct 2026`: the local start date. */
  date: string;
  /** `10:00–10:30`, or `23:30 – Wed, 7 Oct 2026, 00:30` across local midnight. */
  time: string;
  /** `India Standard Time`: the zone's name in force at the start. */
  zoneName: string;
}

/** The pieces of a meeting time in the recipient's zone (custom template variables, Phase 10). */
export function formatMeetingParts(
  startUtc: string,
  endUtc: string,
  timeZone: string,
  { timeFormat = 'H24', locale = DEFAULT_LOCALE }: MeetingTimeOptions = {},
): MeetingParts {
  const zone = parseZone(timeZone);
  const start = fromIsoUtc(startUtc);
  const end = fromIsoUtc(endUtc);
  const hour12 = timeFormat === 'H12';
  const clock = (iso: string) => formatSlotTime(iso, zone, hour12, locale).toUpperCase();
  const date = formatLongDate(start, zone, locale);
  const time =
    localDateOf(start, zone) === localDateOf(end, zone)
      ? `${clock(startUtc)}–${clock(endUtc)}`
      : `${clock(startUtc)} – ${formatLongDate(end, zone, locale)}, ${clock(endUtc)}`;
  return { date, time, zoneName: zoneName(zone, start, locale) };
}

/**
 * A meeting as the recipient reads it, in their zone: `Tue, 6 Oct 2026, 10:00–10:30 (India
 * Standard Time)`. Both dates are shown when the meeting crosses local midnight.
 */
export function formatMeetingTime(
  startUtc: string,
  endUtc: string,
  timeZone: string,
  options: MeetingTimeOptions = {},
): string {
  const { date, time, zoneName: name } = formatMeetingParts(startUtc, endUtc, timeZone, options);
  return `${date}, ${time} (${name})`;
}

/** One instant as the recipient reads it: `Tue, 6 Oct 2026, 18:00 (India Standard Time)`. */
export function formatInstant(
  iso: string,
  timeZone: string,
  { timeFormat = 'H24', locale = DEFAULT_LOCALE }: MeetingTimeOptions = {},
): string {
  const zone = parseZone(timeZone);
  const at = fromIsoUtc(iso);
  const clock = formatSlotTime(iso, zone, timeFormat === 'H12', locale).toUpperCase();
  return `${formatLongDate(at, zone, locale)}, ${clock} (${zoneName(zone, at, locale)})`;
}

const plural = (count: number, unit: string) => `${String(count)} ${unit}${count === 1 ? '' : 's'}`;

/** A reminder's lead time for subjects: `in 24 hours`, `in 1 hour`, `in 15 minutes`, `in 7 days`. */
export function describeLeadTime(minutes: number): string {
  if (minutes > MINUTES_PER_DAY && minutes % MINUTES_PER_DAY === 0) {
    return `in ${plural(minutes / MINUTES_PER_DAY, 'day')}`;
  }
  if (minutes % MINUTES_PER_HOUR === 0) return `in ${plural(minutes / MINUTES_PER_HOUR, 'hour')}`;
  return `in ${plural(minutes, 'minute')}`;
}

/** A meeting length: `30 minutes`, `1 hour`, `1 hour 30 minutes`. */
export function describeDuration(minutes: number): string {
  const hours = Math.floor(minutes / MINUTES_PER_HOUR);
  const rest = minutes % MINUTES_PER_HOUR;
  if (hours === 0) return plural(rest, 'minute');
  return rest === 0 ? plural(hours, 'hour') : `${plural(hours, 'hour')} ${plural(rest, 'minute')}`;
}

/** `Tue, 6 Oct`: a zone-free local date (digest subjects and headings). */
export function formatLocalDate(date: string, locale = DEFAULT_LOCALE): string {
  // Noon UTC is the same calendar date everywhere the formatter could look.
  const format = new Intl.DateTimeFormat(locale, {
    timeZone: 'UTC',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
  return tidy(format.format(fromIsoUtc(`${date}T12:00:00Z`)));
}

/**
 * Phase 13 M6: what a waitlist entry waits for — `Tue, 6 Oct 2026, 10:00–10:30 (…)`, or for a
 * day `any time on Tue 6 Oct`.
 */
export function waitlistTargetText(
  target: { type: 'SLOT'; startUtc: string; endUtc: string } | { type: 'DAY'; date: string },
  timeZone: string,
): string {
  return target.type === 'SLOT'
    ? formatMeetingTime(target.startUtc, target.endUtc, timeZone)
    : `any time on ${formatLocalDate(target.date)}`;
}
