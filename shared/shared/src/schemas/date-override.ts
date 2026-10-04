import { z } from 'zod';

import { daysBetween } from '../calendar-date';
import { normaliseRanges } from '../time-of-day';

import { isoDate, timeRange } from './common';
import { MAX_RANGES_PER_DAY } from './schedule';

export const MAX_OVERRIDE_DATES = 60;
/** Longest span one list request may cover. */
export const MAX_OVERRIDE_RANGE_DAYS = 400;

const uniqueDates = z
  .array(isoDate)
  .min(1, 'Choose at least one date')
  .max(MAX_OVERRIDE_DATES, `Choose at most ${String(MAX_OVERRIDE_DATES)} dates`)
  .refine((dates) => new Set(dates).size === dates.length, 'Each date can appear once');

/** One call sets the same override on up to 60 dates (the calendar's multi-select). */
export const overrideBulkSchema = z
  .strictObject({
    dates: uniqueDates,
    unavailable: z.boolean(),
    ranges: z
      .array(timeRange)
      .max(MAX_RANGES_PER_DAY, `Use at most ${String(MAX_RANGES_PER_DAY)} ranges`),
  })
  .superRefine(({ unavailable, ranges }, ctx) => {
    if (unavailable && ranges.length > 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['ranges'],
        message: 'An unavailable day has no hours',
      });
      return;
    }
    if (!unavailable && ranges.length === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['ranges'],
        message: 'Add at least one range of hours',
      });
      return;
    }
    ranges.forEach((range, index) => {
      const overlaps = ranges.some(
        (other, otherIndex) =>
          otherIndex < index &&
          other.startMinute < range.endMinute &&
          range.startMinute < other.endMinute,
      );
      if (overlaps) {
        ctx.addIssue({ code: 'custom', path: ['ranges', index], message: 'These hours overlap' });
      }
    });
  })
  .transform((value) => ({ ...value, ranges: normaliseRanges(value.ranges) }));

/** `POST …/overrides/delete` (a body on DELETE is dropped by some proxies). */
export const overrideDatesSchema = z.strictObject({ dates: uniqueDates });

/** `GET …/overrides?from&to`: both ends inclusive, at most 400 days. */
export const overrideRangeQuerySchema = z
  .strictObject({ from: isoDate, to: isoDate })
  .superRefine(({ from, to }, ctx) => {
    const span = daysBetween(from, to);
    if (span < 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['to'],
        message: 'The end date must be on or after the start date',
      });
    } else if (span >= MAX_OVERRIDE_RANGE_DAYS) {
      ctx.addIssue({
        code: 'custom',
        path: ['to'],
        message: `Ask for at most ${String(MAX_OVERRIDE_RANGE_DAYS)} days`,
      });
    }
  });

/** What the API returns for one override. */
export const overrideSchema = z.strictObject({
  id: z.uuid(),
  date: isoDate,
  unavailable: z.boolean(),
  ranges: z.array(timeRange),
  source: z.enum(['MANUAL', 'HOLIDAY', 'QUICK_BLOCK']),
});

export type OverrideBulk = z.infer<typeof overrideBulkSchema>;
export type OverrideView = z.infer<typeof overrideSchema>;
export type OverrideDates = z.infer<typeof overrideDatesSchema>;
export type OverrideRangeQuery = z.infer<typeof overrideRangeQuerySchema>;
