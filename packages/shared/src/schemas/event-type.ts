import { z } from 'zod';

import { eventLocationsSchema, locationSchema } from '../locations/schema';

import { hexColor, slug } from './common';
import { eventSettingsSchema } from './event-settings';

export const DURATION_MIN = 5;
export const DURATION_MAX = 720;
export const DURATIONS_MAX_COUNT = 6;
export const EVENT_VISIBILITIES = ['PUBLIC', 'SECRET'] as const;
export const DEFAULT_EVENT_COLOR = '#2563eb';
/**
 * Phase 12: GROUP follows `settings.seats` (saving seats makes the event GROUP). Phase 13: the
 * multi-host kinds are set through `PUT /event-types/:id/hosts`.
 */
export const EVENT_KINDS = ['ONE_ON_ONE', 'GROUP', 'COLLECTIVE', 'ROUND_ROBIN'] as const;
/** Upper bound for a reorder request; far above any real owner's event count. */
export const MAX_EVENT_TYPES = 500;

const duration = z
  .number()
  .int()
  .min(DURATION_MIN, `Use at least ${String(DURATION_MIN)} minutes`)
  .max(DURATION_MAX, 'Use at most 12 hours')
  .multipleOf(5, 'Use a multiple of 5 minutes');

const durations = z
  .array(duration)
  .min(1, 'Choose at least one duration')
  .max(DURATIONS_MAX_COUNT, `Choose at most ${String(DURATIONS_MAX_COUNT)} durations`);

/** Phase 13 M4: `/:username/r/:formSlug` is a routing form, so no event may be called `r`. */
export const RESERVED_EVENT_SLUGS: ReadonlySet<string> = new Set(['r']);
const eventSlug = slug.refine(
  (value) => !RESERVED_EVENT_SLUGS.has(value),
  'This link name is reserved',
);

const title = z.string().trim().min(1, 'Add a title').max(120, 'Use at most 120 characters');
const description = z.string().trim().max(5000, 'Use at most 5000 characters');

interface DurationFields {
  durations?: number[] | undefined;
  defaultDuration?: number | undefined;
}

/** Unique durations, and the default one of them (when both are present). */
function durationsRule(value: DurationFields, ctx: z.RefinementCtx): void {
  const seen = new Set<number>();
  value.durations?.forEach((minutes, index) => {
    if (seen.has(minutes)) {
      ctx.addIssue({
        code: 'custom',
        path: ['durations', index],
        message: 'Each duration can appear once',
      });
    }
    seen.add(minutes);
  });
  if (
    value.durations !== undefined &&
    value.defaultDuration !== undefined &&
    !seen.has(value.defaultDuration)
  ) {
    ctx.addIssue({
      code: 'custom',
      path: ['defaultDuration'],
      message: 'The default duration must be one of the durations',
    });
  }
}

const sortDurations = <T extends DurationFields>(value: T): T =>
  value.durations === undefined
    ? value
    : { ...value, durations: [...value.durations].sort((a, b) => a - b) };

export const eventTypeCreateSchema = z
  .strictObject({
    title,
    /** Derived from the title when omitted. */
    slug: eventSlug.optional(),
    description: description.optional(),
    durations,
    defaultDuration: z.number().int(),
    visibility: z.enum(EVENT_VISIBILITIES).default('PUBLIC'),
    color: hexColor.default(DEFAULT_EVENT_COLOR),
    locations: eventLocationsSchema.default([]),
  })
  .superRefine(durationsRule)
  .transform(sortDurations);

/**
 * Any subset. When only one of durations / defaultDuration is sent, the service checks it
 * against the stored other half.
 */
export const eventTypeUpdateSchema = z
  .strictObject({
    title: title.optional(),
    slug: eventSlug.optional(),
    description: description.nullable().optional(),
    durations: durations.optional(),
    defaultDuration: z.number().int().optional(),
    visibility: z.enum(EVENT_VISIBILITIES).optional(),
    color: hexColor.optional(),
    locations: eventLocationsSchema.optional(),
  })
  .refine((value) => Object.keys(value).length > 0, 'Change at least one field')
  .superRefine(durationsRule)
  .transform(sortDurations);

/** What the API returns for an event type. */
export const eventTypeSchema = z.strictObject({
  id: z.uuid(),
  slug: z.string(),
  title: z.string(),
  description: z.string().nullable(),
  durations: z.array(z.number().int()),
  defaultDuration: z.number().int(),
  kind: z.enum(EVENT_KINDS),
  visibility: z.enum(EVENT_VISIBILITIES),
  color: z.string(),
  /** Display order; `[]` means the host shares details later. */
  locations: z.array(locationSchema),
  position: z.number().int(),
  active: z.boolean(),
  /** `${WEB_PUBLIC_URL}/${username}/${slug}` */
  bookingUrl: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  /** Present on single-item responses (get, create, duplicate). */
  settings: eventSettingsSchema.optional(),
});

export const eventTypeActiveSchema = z.strictObject({ active: z.boolean() });

/** The owner's live event types in their new order: every id exactly once (checked by the API). */
export const eventTypeOrderSchema = z.strictObject({
  // Postgres returns ids in lower case; compare like with like.
  ids: z.array(z.uuid().transform((id) => id.toLowerCase())).max(MAX_EVENT_TYPES),
});

export type EventTypeCreate = z.infer<typeof eventTypeCreateSchema>;
export type EventTypeUpdate = z.infer<typeof eventTypeUpdateSchema>;
export type EventTypeView = z.infer<typeof eventTypeSchema>;
export type EventTypeOrder = z.infer<typeof eventTypeOrderSchema>;
