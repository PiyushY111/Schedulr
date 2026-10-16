import {
  answerKey,
  defaultTemplate,
  sampleVars,
  validateTemplate,
  variablesFor,
} from '@scheduler/email-engine/custom-templates';
import { bookingPreviewVars, renderTemplatePreview } from '@scheduler/email-engine/customization';
import type { PreviewFacts } from '@scheduler/email-engine/customization';
import { DAY_MS, toDbInstant } from '@scheduler/scheduling';
import { TEMPLATE_SLOTS } from '@scheduler/shared';
import type {
  NotificationAudience,
  NotificationTemplateView,
  NotificationTrigger,
  TemplateDefaultView,
  TemplatePreview,
  TemplatePreviewRequest,
  TemplateScopeQuery,
  TemplateSlot,
  TemplatesOverview,
  TemplateUpsert,
  TemplateVariableView,
} from '@scheduler/shared';

import type { Clock } from '../../lib/clock';
import { NotFoundError, ValidationError } from '../../lib/errors';

import type {
  NotificationTemplateRepository,
  TemplateRow,
} from './notification-template.repository';

/** "Preview with this booking": the owner's own bookings only (null otherwise). */
export interface PreviewBookingSource {
  previewFacts: (
    ownerId: string,
    uid: string,
    audience: NotificationAudience,
  ) => Promise<PreviewFacts | null>;
}

export interface NotificationTemplateServiceDeps {
  templates: NotificationTemplateRepository;
  bookings: PreviewBookingSource;
  clock: Clock;
}

/** How far back the overview looks for render fallbacks. */
const FALLBACK_WINDOW_MS = 7 * DAY_MS;
const ANSWERS_PATTERN = 'booking.answers.*';

const eventNotFound = () => new NotFoundError('Event type not found');

const viewOf = (row: TemplateRow): NotificationTemplateView => ({
  id: row.id,
  trigger: row.trigger,
  audience: row.audience,
  eventTypeId: row.eventTypeId,
  subject: row.subject,
  body: row.body,
  updatedAt: row.updatedAt.toISOString(),
});

const sameSlot = (row: TemplateRow, slot: TemplateSlot) =>
  row.trigger === slot.trigger && row.audience === slot.audience;

/**
 * Phase 10 M2: the owner's wording per email, globally or per event type. Saving validates with
 * the engine (positioned issues for the editor); the preview renders the whole email and never
 * stores or sends anything. Sends pick the version at send time (worker).
 */
export function createNotificationTemplateService({
  templates,
  bookings,
  clock,
}: NotificationTemplateServiceDeps) {
  /** The event's question keys (`booking.answers.<key>`); 404 when it is not the owner's. */
  async function answerKeysOf(ownerId: string, eventTypeId: string): Promise<string[]> {
    const labels = await templates.eventQuestionLabels(ownerId, eventTypeId);
    if (labels === null) throw eventNotFound();
    return labels.map(answerKey).filter((key) => key !== '');
  }

  return {
    async overview(
      ownerId: string,
      { eventTypeId }: TemplateScopeQuery,
    ): Promise<TemplatesOverview> {
      if (eventTypeId !== undefined) await answerKeysOf(ownerId, eventTypeId);
      const since = toDbInstant(clock.now() - FALLBACK_WINDOW_MS);
      const [rows, fallbacks] = await Promise.all([
        templates.listForOwner(ownerId),
        templates.lastFallbacks(ownerId, since),
      ]);
      const lastFallback = (templateIds: readonly string[]) =>
        fallbacks.find((fallback) => templateIds.includes(fallback.templateId))?.at ?? null;
      const items = TEMPLATE_SLOTS.map((slot) => {
        const forSlot = rows.filter((row) => sameSlot(row, slot));
        const global = forSlot.find((row) => row.eventTypeId === null) ?? null;
        const at = lastFallback(forSlot.map((row) => row.id));
        return {
          ...slot,
          global: global === null ? null : viewOf(global),
          eventOverrides: forSlot.filter((row) => row.eventTypeId !== null).length,
          lastFallbackAt: at === null ? null : at.toISOString(),
        };
      });
      const eventTemplates =
        eventTypeId === undefined
          ? []
          : rows.filter((row) => row.eventTypeId === eventTypeId).map(viewOf);
      return { items, eventTemplates };
    },

    defaults: ({ trigger, audience }: TemplateSlot): TemplateDefaultView => ({
      trigger,
      audience,
      ...defaultTemplate(trigger, audience),
    }),

    async save(
      ownerId: string,
      slot: TemplateSlot,
      { eventTypeId }: TemplateScopeQuery,
      content: TemplateUpsert,
    ): Promise<NotificationTemplateView> {
      const answerKeys =
        eventTypeId === undefined ? undefined : await answerKeysOf(ownerId, eventTypeId);
      const issues = validateTemplate({ trigger: slot.trigger, ...content }, { answerKeys });
      if (issues.length > 0) {
        throw new ValidationError('The template has problems', { details: { issues } });
      }
      return viewOf(await templates.save(ownerId, slot, eventTypeId ?? null, content));
    },

    /** Back to the next level (event → global → built-in). Idempotent. */
    async reset(ownerId: string, slot: TemplateSlot, { eventTypeId }: TemplateScopeQuery) {
      if (eventTypeId !== undefined) await answerKeysOf(ownerId, eventTypeId);
      await templates.remove(ownerId, slot, eventTypeId ?? null);
    },

    async preview(ownerId: string, request: TemplatePreviewRequest): Promise<TemplatePreview> {
      const { trigger, audience, subject, body, eventTypeId, bookingUid } = request;
      const answerKeys =
        eventTypeId === undefined ? undefined : await answerKeysOf(ownerId, eventTypeId);
      let vars = sampleVars(trigger);
      if (bookingUid !== undefined) {
        const facts = await bookings.previewFacts(ownerId, bookingUid, audience);
        if (facts === null) throw new NotFoundError('Booking not found');
        vars = bookingPreviewVars(trigger, facts);
      }
      return renderTemplatePreview({ trigger, subject, body }, vars, { answerKeys });
    },

    /** The variable picker: an event's real answer keys replace the `booking.answers.*` pattern. */
    async variables(
      ownerId: string,
      trigger: NotificationTrigger,
      { eventTypeId }: TemplateScopeQuery,
    ): Promise<TemplateVariableView[]> {
      const specs = variablesFor(trigger).map(({ name, kind, description }) => ({
        name,
        kind,
        description,
      }));
      if (eventTypeId === undefined) return specs;
      const keys = await answerKeysOf(ownerId, eventTypeId);
      const pattern = specs.find((spec) => spec.name === ANSWERS_PATTERN);
      if (pattern === undefined) return specs;
      return [
        ...specs.filter((spec) => spec !== pattern),
        ...keys.map((key) => ({ ...pattern, name: `booking.answers.${key}` })),
      ];
    },
  };
}

export type NotificationTemplateService = ReturnType<typeof createNotificationTemplateService>;
