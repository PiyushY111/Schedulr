import { z } from 'zod';

import type { Evaluation } from './evaluate';
import {
  routingConditionSchema,
  routingFieldsSchema,
  routingTargetSchema,
  ROUTING_CONDITIONS_MAX,
} from './schema';
import type { RoutingField, RoutingTarget } from './schema';

/** Same rule as event slugs (they share the `/:username/…` space under `/r/`). */
export const routingSlugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(1)
  .max(60, 'Use at most 60 characters')
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Use lowercase letters, numbers and single hyphens');

const title = z.string().trim().min(1, 'Add a title').max(120, 'Use at most 120 characters');
const description = z.string().trim().max(2000, 'Use at most 2000 characters');

/** `POST /routing-forms`. */
export const routingFormCreateSchema = z.strictObject({
  slug: routingSlugSchema,
  title,
  description: description.optional(),
  fields: routingFieldsSchema.default([]),
  fallback: routingTargetSchema,
});
export type RoutingFormCreate = z.input<typeof routingFormCreateSchema>;

/** `PATCH /routing-forms/:id` (fields and rules have their own endpoints). */
export const routingFormPatchSchema = z
  .strictObject({
    slug: routingSlugSchema.optional(),
    title: title.optional(),
    description: description.nullable().optional(),
    active: z.boolean().optional(),
    fallback: routingTargetSchema.optional(),
  })
  .refine((value) => Object.keys(value).length > 0, 'Change at least one field');
export type RoutingFormPatch = z.input<typeof routingFormPatchSchema>;

/** `PUT /routing-forms/:id/fields`: the whole list, in display order. */
export const routingFieldsUpdateSchema = z.strictObject({ fields: routingFieldsSchema });

const ruleBody = {
  match: z.enum(['all', 'any']),
  conditions: z
    .array(routingConditionSchema)
    .min(1, 'Add at least one condition')
    .max(ROUTING_CONDITIONS_MAX),
  target: routingTargetSchema,
};

/** `POST /routing-forms/:id/rules` (appended last). */
export const routingRuleCreateSchema = z.strictObject(ruleBody);
export type RoutingRuleCreate = z.input<typeof routingRuleCreateSchema>;

/** `PATCH /routing-forms/:id/rules/:ruleId`. */
export const routingRulePatchSchema = z
  .strictObject({
    match: ruleBody.match.optional(),
    conditions: ruleBody.conditions.optional(),
    target: ruleBody.target.optional(),
  })
  .refine((value) => Object.keys(value).length > 0, 'Change at least one field');
export type RoutingRulePatch = z.input<typeof routingRulePatchSchema>;

/** `PUT /routing-forms/:id/rules/order`: every rule id exactly once, in the new order. */
export const routingRuleOrderSchema = z.strictObject({ ids: z.array(z.uuid()).max(50) });

const answers = z.record(z.string().max(40), z.unknown());

/** `POST /routing-forms/:id/test` (nothing is stored). */
export const routingTestSchema = z.strictObject({ answers });

/** The `utm_*` params the public page had (only these five travel to an external target). */
export const UTM_KEYS = [
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
] as const;

/** `POST /public/routing/:username/:formSlug` (the bot check travels beside it, like sign-up). */
export const routingSubmitSchema = z.strictObject({
  answers,
  utm: z.partialRecord(z.enum(UTM_KEYS), z.string().trim().max(200)).optional(),
});
export type RoutingSubmit = z.input<typeof routingSubmitSchema>;

export interface RoutingRuleView {
  id: string;
  position: number;
  match: 'all' | 'any';
  conditions: z.output<typeof routingConditionSchema>[];
  target: RoutingTarget;
}

export interface RoutingFormView {
  id: string;
  slug: string;
  title: string;
  description: string | null;
  active: boolean;
  fields: RoutingField[];
  fallback: RoutingTarget;
  rules: RoutingRuleView[];
  /** `${WEB_PUBLIC_URL}/${username}/r/${slug}` */
  publicUrl: string;
  createdAt: string;
  updatedAt: string;
}

/** What `GET /routing-forms` lists. */
export interface RoutingFormSummary {
  id: string;
  slug: string;
  title: string;
  active: boolean;
  ruleCount: number;
  submissionCount: number;
  publicUrl: string;
}

/** 409 FIELD_IN_USE: `details` names who still uses the fields being removed. */
export interface FieldInUseDetails {
  fieldIds: string[];
  rules: { id: string; position: number }[];
  fallback: boolean;
}

/** `POST /routing-forms/:id/test`. */
export type RoutingTestResult = Evaluation;

export interface RoutingStatsRow {
  /** Null: the fallback (or a rule deleted since). */
  ruleId: string | null;
  position: number | null;
  targetType: 'EVENT_TYPE' | 'EXTERNAL_URL' | 'MESSAGE';
  eventTypeId: string | null;
  submissions: number;
  bookings: number;
}

/** `GET /routing-forms/:id/stats`. */
export interface RoutingStats {
  total: number;
  booked: number;
  /** booked / submissions sent to an event (0 when none were). */
  conversion: number;
  rows: RoutingStatsRow[];
}

/** `GET /public/routing/:username/:formSlug`. */
export interface PublicRoutingForm {
  title: string;
  description: string | null;
  fields: RoutingField[];
}

/** Where the visitor goes next. Event links carry the prefill and the opaque `rs` token. */
export type RoutingDestination =
  | { type: 'event_type'; url: string }
  | { type: 'external_url'; url: string }
  | { type: 'message'; text: string };
