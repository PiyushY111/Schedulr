import { z } from 'zod';

/** Same values as the Prisma `NotificationTrigger` enum. */
export const NOTIFICATION_TRIGGERS = [
  'BOOKING_CONFIRMED',
  'BOOKING_RESCHEDULED',
  'BOOKING_CANCELLED',
  'REMINDER',
  'FOLLOW_UP',
  'RESCHEDULE_REQUESTED',
] as const;
export type NotificationTrigger = (typeof NOTIFICATION_TRIGGERS)[number];

export const NOTIFICATION_AUDIENCES = ['INVITEE', 'OWNER'] as const;
export type NotificationAudience = (typeof NOTIFICATION_AUDIENCES)[number];

export const TEMPLATE_SUBJECT_MAX = 200;
export const TEMPLATE_BODY_MAX = 20_000;

export interface TemplateSlot {
  trigger: NotificationTrigger;
  audience: NotificationAudience;
}

/** The emails an owner can reword. Follow-ups and reschedule requests only go to the invitee. */
const INVITEE_ONLY: readonly NotificationTrigger[] = ['FOLLOW_UP', 'RESCHEDULE_REQUESTED'];

export const TEMPLATE_SLOTS: readonly TemplateSlot[] = NOTIFICATION_TRIGGERS.flatMap((trigger) =>
  NOTIFICATION_AUDIENCES.filter(
    (audience) => audience === 'INVITEE' || !INVITEE_ONLY.includes(trigger),
  ).map((audience) => ({ trigger, audience })),
);

export const isTemplateSlot = (trigger: string, audience: string): boolean =>
  TEMPLATE_SLOTS.some((slot) => slot.trigger === trigger && slot.audience === audience);

const triggerSchema = z.enum(NOTIFICATION_TRIGGERS);
const audienceSchema = z.enum(NOTIFICATION_AUDIENCES);

/** `:trigger/:audience` path parameters. */
export const templateSlotSchema = z
  .strictObject({ trigger: triggerSchema, audience: audienceSchema })
  .refine((slot) => isTemplateSlot(slot.trigger, slot.audience), {
    message: 'This email cannot be customized for this audience',
    path: ['audience'],
  });

/**
 * PUT body. Content rules (variables, links) are checked by the engine's validateTemplate, which
 * returns positioned issues for the editor; this schema only bounds the input.
 */
export const templateUpsertSchema = z.strictObject({
  subject: z
    .string()
    .max(TEMPLATE_SUBJECT_MAX, `Use at most ${String(TEMPLATE_SUBJECT_MAX)} characters`),
  body: z.string().max(TEMPLATE_BODY_MAX, `Use at most ${String(TEMPLATE_BODY_MAX)} characters`),
});
export type TemplateUpsert = z.infer<typeof templateUpsertSchema>;

/** `?eventTypeId=`: absent = the global templates. */
export const templateScopeQuerySchema = z.strictObject({ eventTypeId: z.uuid().optional() });
export type TemplateScopeQuery = z.infer<typeof templateScopeQuerySchema>;

export const templatePreviewSchema = z
  .strictObject({
    trigger: triggerSchema,
    audience: audienceSchema,
    subject: templateUpsertSchema.shape.subject,
    body: templateUpsertSchema.shape.body,
    eventTypeId: z.uuid().optional(),
    /** Preview with a real booking's values (the owner's own bookings only). */
    bookingUid: z.string().min(1).max(64).optional(),
  })
  .refine((preview) => isTemplateSlot(preview.trigger, preview.audience), {
    message: 'This email cannot be customized for this audience',
    path: ['audience'],
  });
export type TemplatePreviewRequest = z.infer<typeof templatePreviewSchema>;

/** A problem in the editor, by field and 1-based line/column. */
export interface TemplateIssueView {
  field: 'subject' | 'body';
  code: string;
  message: string;
  line: number;
  column: number;
}

export interface NotificationTemplateView {
  id: string;
  trigger: NotificationTrigger;
  audience: NotificationAudience;
  /** Null for the global template. */
  eventTypeId: string | null;
  subject: string;
  body: string;
  updatedAt: string;
}

/** One row of Settings → Notifications → Email templates. */
export interface TemplateOverviewItem extends TemplateSlot {
  /** The global override, or null when the built-in wording is used. */
  global: NotificationTemplateView | null;
  /** How many event types have their own wording for this email. */
  eventOverrides: number;
  /** The last time a custom version failed to render and the default was sent instead. */
  lastFallbackAt: string | null;
}

export interface TemplatesOverview {
  items: TemplateOverviewItem[];
  /** With `?eventTypeId=`: that event's own templates. */
  eventTemplates: NotificationTemplateView[];
}

/** The built-in wording as editable Markdown-lite (the editor's starting point). */
export interface TemplateDefaultView extends TemplateSlot {
  subject: string;
  body: string;
}

export interface TemplateVariableView {
  name: string;
  kind: 'text' | 'url' | 'datetime' | 'email';
  description: string;
}

export interface TemplatePreview {
  /** Null when the template has issues (see `issues`). */
  rendered: { subject: string; html: string; text: string } | null;
  issues: TemplateIssueView[];
}
