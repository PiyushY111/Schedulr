import { z } from 'zod';

import { normaliseRanges } from '../time-of-day';

import { ianaTimeZone, minuteOfDay } from './common';

export const MAX_WEEKLY_RULES = 70;

/** ISO weekday: 1 (Mon) … 7 (Sun). Shared by weekly rules and global rules (Phase 9). */
export const isoWeekdaySchema = z
  .number()
  .int()
  .min(1, 'Choose a weekday')
  .max(7, 'Choose a weekday');
export const MAX_RANGES_PER_DAY = 10;

const scheduleName = z.string().trim().min(1, 'Add a name').max(80, 'Use at most 80 characters');

export const scheduleCreateSchema = z.strictObject({
  name: scheduleName,
  timeZone: ianaTimeZone,
  /** Copy this schedule's weekly rules (not its overrides). */
  copyFromId: z.uuid('Choose a schedule').optional(),
});

export const scheduleUpdateSchema = z
  .strictObject({ name: scheduleName.optional(), timeZone: ianaTimeZone.optional() })
  .refine((value) => Object.keys(value).length > 0, 'Change at least one field');

export const weeklyRuleSchema = z
  .strictObject({
    weekday: isoWeekdaySchema,
    startMinute: minuteOfDay,
    endMinute: minuteOfDay,
  })
  .refine((rule) => rule.startMinute < rule.endMinute, {
    path: ['endMinute'],
    message: 'End time must be after the start time',
  });

export type WeeklyRule = z.infer<typeof weeklyRuleSchema>;

/** Overlaps on the same weekday (issue on the later rule) and more than 10 ranges on a day. */
function checkWeek(rules: WeeklyRule[], ctx: z.RefinementCtx): void {
  const perDay = new Map<number, number>();
  rules.forEach((rule, index) => {
    const count = (perDay.get(rule.weekday) ?? 0) + 1;
    perDay.set(rule.weekday, count);
    if (count > MAX_RANGES_PER_DAY) {
      ctx.addIssue({
        code: 'custom',
        path: [index],
        message: `Use at most ${String(MAX_RANGES_PER_DAY)} ranges per day`,
      });
    }
    const conflictsWith = rules.findIndex(
      (other, otherIndex) =>
        otherIndex < index &&
        other.weekday === rule.weekday &&
        other.startMinute < rule.endMinute &&
        rule.startMinute < other.endMinute,
    );
    if (conflictsWith !== -1) {
      ctx.addIssue({
        code: 'custom',
        path: [index],
        message: 'This range overlaps another one on the same day',
        params: { weekday: rule.weekday, conflictsWith },
      });
    }
  });
}

/** Sorted by weekday then start, with touching ranges merged. */
function normaliseWeek(rules: WeeklyRule[]): WeeklyRule[] {
  const weekdays = [...new Set(rules.map((rule) => rule.weekday))].sort((a, b) => a - b);
  return weekdays.flatMap((weekday) =>
    normaliseRanges(rules.filter((rule) => rule.weekday === weekday)).map((range) => ({
      weekday,
      ...range,
    })),
  );
}

export const weeklyRulesSchema = z
  .array(weeklyRuleSchema)
  .max(MAX_WEEKLY_RULES, `Use at most ${String(MAX_WEEKLY_RULES)} ranges`)
  .superRefine(checkWeek)
  .transform(normaliseWeek);

/** `PUT /schedules/:id/rules` body. */
export const weeklyRulesBodySchema = z.strictObject({ rules: weeklyRulesSchema });

export type ScheduleCreate = z.infer<typeof scheduleCreateSchema>;
export type ScheduleUpdate = z.infer<typeof scheduleUpdateSchema>;
