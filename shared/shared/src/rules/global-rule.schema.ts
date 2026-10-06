import { z } from 'zod';

import { minuteOfDay } from '../schemas/common';
import { isoWeekdaySchema } from '../schemas/schedule';

/**
 * Owner-wide scheduling rules (Phase 9 M4): one schema shared by the API (validation), the
 * repository (stored JSON is re-parsed on read) and the web forms.
 */
export const GLOBAL_RULE_TYPES = [
  'MAX_MEETINGS_PER_DAY',
  'MAX_MEETINGS_PER_WEEK',
  'MAX_MEETING_HOURS_PER_DAY',
  'MEETING_FREE_WEEKDAYS',
  'FOCUS_BLOCK',
  'MIN_GAP',
] as const;

export type GlobalRuleType = (typeof GLOBAL_RULE_TYPES)[number];

/** Every type except focus blocks is one-per-owner (partial unique index in the database). */
export const isSingletonRuleType = (type: GlobalRuleType): boolean => type !== 'FOCUS_BLOCK';

export const RULE_LIMITS = {
  perDay: { min: 1, max: 50 },
  perWeek: { min: 1, max: 200 },
  hoursPerDayMinutes: { min: 15, max: 1440, step: 15 },
  minGapMinutes: { min: 5, max: 240 },
  focusLabelMax: 60,
} as const;

const limit = (min: number, max: number) =>
  z
    .number()
    .int('Use a whole number')
    .min(min, `Use at least ${String(min)}`)
    .max(max, `Use at most ${String(max)}`);

const distinctWeekdays = (weekdays: readonly number[]) =>
  new Set(weekdays).size === weekdays.length;

const weekdays = z.array(isoWeekdaySchema).min(1, 'Choose at least one weekday');

const { perDay, perWeek, hoursPerDayMinutes: hours, minGapMinutes: gap } = RULE_LIMITS;

export const globalRuleConfigSchemas = {
  MAX_MEETINGS_PER_DAY: z.strictObject({ limit: limit(perDay.min, perDay.max) }),
  MAX_MEETINGS_PER_WEEK: z.strictObject({ limit: limit(perWeek.min, perWeek.max) }),
  /** Minutes, not hours: no floats. */
  MAX_MEETING_HOURS_PER_DAY: z.strictObject({
    minutes: limit(hours.min, hours.max).multipleOf(hours.step, 'Use steps of 15 minutes'),
  }),
  MEETING_FREE_WEEKDAYS: z
    .strictObject({
      // At least one bookable day must remain.
      weekdays: weekdays.max(6, 'Leave at least one day for meetings'),
    })
    .refine((c) => distinctWeekdays(c.weekdays), {
      path: ['weekdays'],
      message: 'Each weekday can appear once',
    }),
  /** Owner-local wall-clock minutes; a block may not cross midnight (create two blocks). */
  FOCUS_BLOCK: z
    .strictObject({
      weekdays,
      startMinute: minuteOfDay,
      endMinute: minuteOfDay,
      label: z
        .string()
        .trim()
        .max(
          RULE_LIMITS.focusLabelMax,
          `Use at most ${String(RULE_LIMITS.focusLabelMax)} characters`,
        )
        .optional(),
    })
    .refine((c) => distinctWeekdays(c.weekdays), {
      path: ['weekdays'],
      message: 'Each weekday can appear once',
    })
    .refine((c) => c.endMinute > c.startMinute, {
      path: ['endMinute'],
      message: 'End must be after start',
    }),
  MIN_GAP: z.strictObject({ minutes: limit(gap.min, gap.max) }),
} as const satisfies Record<GlobalRuleType, z.ZodType>;

export type GlobalRuleConfig<T extends GlobalRuleType> = z.infer<
  (typeof globalRuleConfigSchemas)[T]
>;

const UNKNOWN_TYPE = `Choose a rule type: ${GLOBAL_RULE_TYPES.join(', ')}`;

const ruleVariant = <T extends GlobalRuleType>(type: T) =>
  z.object({ type: z.literal(type), config: globalRuleConfigSchemas[type] });

const variants = [
  ruleVariant('MAX_MEETINGS_PER_DAY'),
  ruleVariant('MAX_MEETINGS_PER_WEEK'),
  ruleVariant('MAX_MEETING_HOURS_PER_DAY'),
  ruleVariant('MEETING_FREE_WEEKDAYS'),
  ruleVariant('FOCUS_BLOCK'),
  ruleVariant('MIN_GAP'),
] as const;

/** A rule's type and config: what the engine applies. */
export const globalRuleSchema = z.discriminatedUnion('type', variants, { error: UNKNOWN_TYPE });

export type GlobalRule = z.infer<typeof globalRuleSchema>;

const placement = {
  active: z.boolean().optional(),
  position: z.number().int().min(0).max(1000).optional(),
};

/** `POST /global-rules`: a rule, optionally inactive (rules can be prepared before enabling). */
export const globalRuleCreateSchema = z.discriminatedUnion(
  'type',
  [
    variants[0].extend(placement).strict(),
    variants[1].extend(placement).strict(),
    variants[2].extend(placement).strict(),
    variants[3].extend(placement).strict(),
    variants[4].extend(placement).strict(),
    variants[5].extend(placement).strict(),
  ],
  { error: UNKNOWN_TYPE },
);

export type GlobalRuleCreate = z.infer<typeof globalRuleCreateSchema>;

/**
 * `PATCH /global-rules/:id`. The type is immutable (delete and create to change it): an unknown
 * key such as `type` is refused. `config` is checked against the stored type by the service.
 */
export const globalRulePatchSchema = z
  .strictObject({
    config: z.record(z.string(), z.unknown()).optional(),
    active: placement.active,
    position: placement.position,
  })
  .refine((value) => Object.keys(value).length > 0, 'Change at least one field');

export type GlobalRulePatch = z.infer<typeof globalRulePatchSchema>;

/** What the API returns for one stored rule. */
export type GlobalRuleView = GlobalRule & { id: string; active: boolean; position: number };

/** `POST /global-rules/preview`: slots the rule would remove over the next 14 days. */
export interface GlobalRulePreview {
  /** The sample event the preview ran on (the owner's first active one); null when none. */
  eventTypeId: string | null;
  removed: number;
  /** Owner-local dates that lose slots. */
  days: { date: string; removed: number }[];
}

/** Parses a stored `(type, config)` pair; `null` when the JSON no longer matches the schema. */
export function parseStoredRule(type: string, config: unknown): GlobalRule | null {
  const parsed = globalRuleSchema.safeParse({ type, config });
  return parsed.success ? parsed.data : null;
}
