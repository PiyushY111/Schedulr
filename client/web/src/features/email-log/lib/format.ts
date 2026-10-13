import { now } from '../../../lib/clock.ts';
import { fromIsoUtc } from '../../../lib/time.ts';
import type { IanaZone } from '../../../lib/time.ts';

export interface Display {
  zone: IanaZone;
  hour12: boolean;
  locale: string;
}

/** `12 Oct 2026, 10:00`: an instant in the owner's zone. */
export function formatStamp(iso: string, { zone, hour12, locale }: Display): string {
  return new Intl.DateTimeFormat(locale, {
    timeZone: zone,
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    second: undefined,
    hour12,
  }).format(fromIsoUtc(iso));
}

const UNITS: readonly [Intl.RelativeTimeFormatUnit, number][] = [
  ['day', 86_400],
  ['hour', 3_600],
  ['minute', 60],
];

/** `3 hours ago`, `in 5 minutes`. */
export function formatRelative(iso: string, locale: string): string {
  const seconds = Math.round((fromIsoUtc(iso) - now()) / 1000);
  const relative = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  for (const [unit, size] of UNITS) {
    if (Math.abs(seconds) >= size) return relative.format(Math.round(seconds / size), unit);
  }
  return relative.format(seconds, 'second');
}
