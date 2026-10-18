import { z } from 'zod';

import { isValidZone, MINUTES_PER_DAY, parseLocalDate } from '../time';
import type { LocalDate } from '../time';

import type { EngineInput } from './types';

/** For the API adapter's dev-mode assertion on the DB → engine mapping, and for fixtures. */
const epochMs = z.number();
const minute = z.number().int().min(0).max(MINUTES_PER_DAY);
const zone = z.string().refine(isValidZone, 'Not an IANA time zone');
const localDate = z
  .string()
  .refine((value) => {
    try {
      parseLocalDate(value);
      return true;
    } catch {
      return false;
    }
  }, 'Not a date (YYYY-MM-DD)')
  .transform((v) => v as LocalDate);
const interval = z
  .object({ start: epochMs, end: epochMs })
  .refine((i) => i.end >= i.start, 'The interval ends before it starts');
const minuteRange = z
  .object({ startMinute: minute, endMinute: minute })
  .refine((r) => r.endMinute > r.startMinute, 'The range ends before it starts');
const count = z.number().int().min(0);
const weekdays = z.array(z.number().int().min(1).max(7));

const globalRule = z.discriminatedUnion('type', [
  z.object({ type: z.literal('MAX_MEETINGS_PER_DAY'), config: z.object({ limit: count }) }),
  z.object({ type: z.literal('MAX_MEETINGS_PER_WEEK'), config: z.object({ limit: count }) }),
  z.object({ type: z.literal('MAX_MEETING_HOURS_PER_DAY'), config: z.object({ minutes: count }) }),
  z.object({ type: z.literal('MEETING_FREE_WEEKDAYS'), config: z.object({ weekdays }) }),
  z.object({
    type: z.literal('FOCUS_BLOCK'),
    config: z.object({
      weekdays,
      startMinute: minute,
      endMinute: minute,
      label: z.string().optional(),
    }),
  }),
  z.object({ type: z.literal('MIN_GAP'), config: z.object({ minutes: count }) }),
]);

const globalRulesContext = z.object({
  rules: z.array(globalRule),
  ownerZone: zone,
  weekStart: z.union([z.literal(1), z.literal(7)]),
  existingBookings: z.array(interval),
  vacations: z.array(z.object({ startDate: localDate, endDate: localDate })),
  pausedAt: epochMs.nullable(),
  bypassFocusBlocks: z.boolean(),
  bufferBeforeMin: count,
  bufferAfterMin: count,
});

export const engineInputSchema = z.object({
  now: epochMs,
  range: interval,
  hostZone: zone,
  weeklyRules: z.array(
    z
      .object({
        weekday: z.literal([1, 2, 3, 4, 5, 6, 7]),
        startMinute: minute,
        endMinute: minute,
      })
      .refine((r) => r.endMinute > r.startMinute, 'The rule ends before it starts'),
  ),
  overrides: z.array(
    z.object({ date: localDate, unavailable: z.boolean(), ranges: z.array(minuteRange) }),
  ),
  busy: z.array(interval),
  existingBookingStarts: z.array(epochMs),
  settings: z.object({
    durationMin: z.number().int().positive(),
    slotStepMin: z.number().int().min(5),
    bufferBeforeMin: count,
    bufferAfterMin: count,
    minNoticeMin: count,
    window: z.discriminatedUnion('type', [
      z.object({
        type: z.literal('rolling'),
        days: z.number().int().positive(),
        businessDaysOnly: z.boolean(),
      }),
      z.object({ type: z.literal('range'), start: localDate, end: localDate }),
      z.object({ type: z.literal('indefinite') }),
    ]),
    dailyLimit: count.nullable(),
    weeklyLimit: count.nullable(),
    weekStart: z.union([z.literal(1), z.literal(7)]),
  }),
  globalRules: globalRulesContext.optional(),
  workingIntervalsOverride: z.array(interval).optional(),
  seats: z
    .object({
      seatLimit: z.number().int().positive(),
      sessions: z.array(
        z
          .object({ start: epochMs, end: epochMs, seatsLeft: z.number().int() })
          .refine((s) => s.end > s.start, 'The session ends before it starts'),
      ),
    })
    .optional(),
}) satisfies z.ZodType<EngineInput>;
