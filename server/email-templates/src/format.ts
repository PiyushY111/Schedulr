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

/**
 * A meeting as the recipient reads it, in their zone: `Tue, 6 Oct 2026, 10:00–10:30 (India
 * Standard Time)`. Both dates are shown when the meeting crosses local midnight.
 */
export function formatMeetingTime(
  startUtc: string,
  endUtc: string,
  timeZone: string,
  { timeFormat = 'H24', locale = DEFAULT_LOCALE }: MeetingTimeOptions = {},
): string {
  const zone = parseZone(timeZone);
  const start = fromIsoUtc(startUtc);
  const end = fromIsoUtc(endUtc);
  const hour12 = timeFormat === 'H12';
  const time = (iso: string) => formatSlotTime(iso, zone, hour12, locale).toUpperCase();
  const name = zoneName(zone, start, locale);
  const startDay = formatLongDate(start, zone, locale);

  if (localDateOf(start, zone) === localDateOf(end, zone)) {
    return `${startDay}, ${time(startUtc)}–${time(endUtc)} (${name})`;
  }
  const endDay = formatLongDate(end, zone, locale);
  return `${startDay}, ${time(startUtc)} – ${endDay}, ${time(endUtc)} (${name})`;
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
