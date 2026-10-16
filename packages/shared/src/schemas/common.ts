import { z } from 'zod';

import { MINUTES_PER_DAY } from '../time-of-day';

import { timeZoneSchema } from './auth';

/** Minutes since midnight; 1440 means 24:00 (end of day). */
export const minuteOfDay = z.number().int().min(0).max(MINUTES_PER_DAY);

export const timeRange = z
  .strictObject({ startMinute: minuteOfDay, endMinute: minuteOfDay })
  .refine((range) => range.startMinute < range.endMinute, {
    path: ['endMinute'],
    message: 'End time must be after the start time',
  });

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

const isRealDate = (value: string) => {
  const match = ISO_DATE.exec(value);
  if (!match) return false;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return date.toISOString().slice(0, 10) === value;
};

/** Two RFC 3339 instants (any offsets): whether `endUtc` is strictly later than `startUtc`. */
export const endsAfter = (startUtc: string, endUtc: string): boolean =>
  Date.parse(endUtc) > Date.parse(startUtc);

/** A real calendar date as `YYYY-MM-DD` (wall clock; no time zone). */
export const isoDate = z.string().refine(isRealDate, 'Use a real date (YYYY-MM-DD)');

/**
 * IANA zone. Reuses the auth rule, which asks Intl directly: `Intl.supportedValuesOf` lists only
 * canonical ICU ids and would reject current names such as `Asia/Kolkata`.
 */
export const ianaTimeZone = timeZoneSchema;

export const hexColor = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^#[0-9a-f]{6}$/, 'Use a colour like #2563eb');

const MAX_URL_LENGTH = 2048;

const isSafeHttpsUrl = (value: string) => {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.username === '' && url.password === '';
  } catch {
    return false;
  }
};

/** An https URL without embedded credentials (no javascript:, http:, user:pass@). */
export const httpsUrl = z
  .string()
  .trim()
  .max(MAX_URL_LENGTH, 'Use a shorter link')
  .refine(isSafeHttpsUrl, 'Use a full https:// link');

export const SLUG_MAX_LENGTH = 60;

export const slug = z
  .string()
  .min(1)
  .max(SLUG_MAX_LENGTH, `Use at most ${String(SLUG_MAX_LENGTH)} characters`)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Use lowercase letters, numbers and single hyphens');
