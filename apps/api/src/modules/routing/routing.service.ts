import type { z } from 'zod';

import { evaluate, routingFormSchema } from '@scheduler/routing';
import type {
  FieldInUseDetails,
  RoutingField,
  RoutingForm,
  RoutingFormCreate,
  RoutingFormPatch,
  RoutingFormSummary,
  RoutingFormView,
  RoutingRuleCreate,
  RoutingRulePatch,
  RoutingStats,
  RoutingTarget,
  RoutingTestResult,
} from '@scheduler/routing';
import { toIsoUtc } from '@scheduler/scheduling';
import { ErrorCode } from '@scheduler/shared';
import type { PublicQuestion } from '@scheduler/shared';

import { AppError, fieldError, NotFoundError, ValidationError } from '../../lib/errors';
import type { Logger } from '../../lib/logger';
import { validationDetails } from '../../middleware/validate';
import { UniqueViolationError } from '../auth/user.repository';
import { csvLine, UTF8_BOM } from '../bookings/export/csv';

import type { FormRow, RoutingRepository, TargetEventRow } from './routing.repository';

export interface RoutingServiceDeps {
  repository: RoutingRepository;
  questions: { publicFor(eventTypeId: string): Promise<PublicQuestion[]> };
  webUrl: string;
  logger: Logger;
}

/** The CSV export's cap (newest first). */
export const CSV_MAX_ROWS = 10_000;

const notFound = () => new NotFoundError('Routing form not found');
const slugTaken = () =>
  new AppError(ErrorCode.SLUG_TAKEN, 409, 'You already have a form at this link');

/** A placeholder id for a rule being created (the database gives the real one). */
const NEW_RULE = 'new-rule';

const invalid = (error: z.ZodError) =>
  new ValidationError('Invalid request', { details: { body: validationDetails(error) } });

/** A stored row → the domain form. Rows are written validated, so a failure is a bug (500). */
export function formOf(row: FormRow): RoutingForm {
  return routingFormSchema.parse({
    fields: row.fields,
    rules: row.rules.map((rule) => ({
      id: rule.id,
      position: rule.position,
      match: rule.match === 'ALL' ? 'all' : 'any',
      conditions: rule.conditions,
      target: rule.target,
    })),
    fallback: row.fallbackTarget,
  });
}

/** Whether a target event may be used: the owner's, live, bookable through its own link. */
export const usableEvent = (event: TargetEventRow | null): event is TargetEventRow =>
  event !== null && event.visibility !== 'HIDDEN' && event.kind !== 'ONE_OFF';

const publicUrlOf = (webUrl: string, username: string, slug: string) =>
  new URL(`/${username}/r/${slug}`, webUrl).toString();

/** Who still uses fields that are about to go (409 FIELD_IN_USE). */
function usersOf(form: RoutingForm, removed: ReadonlySet<string>): FieldInUseDetails | null {
  if (removed.size === 0) return null;
  const uses = (target: RoutingTarget) =>
    target.type === 'event_type' && Object.keys(target.prefill).some((id) => removed.has(id));
  const rules = form.rules
    .filter(
      (rule) =>
        rule.conditions.some((condition) => removed.has(condition.fieldId)) || uses(rule.target),
    )
    .map((rule) => ({ id: rule.id, position: rule.position }));
  const fallback = uses(form.fallback);
  if (rules.length === 0 && !fallback) return null;
  return { fieldIds: [...removed], rules, fallback };
}

/** Phase 13 M4: the owner's routing forms (owner-only routes). */
export function createRoutingService({
  repository,
  questions,
  webUrl,
  logger,
}: RoutingServiceDeps) {
  async function load(ownerId: string, formId: string) {
    const row = await repository.find(ownerId, formId);
    if (row === null) throw notFound();
    return { row, form: formOf(row) };
  }

  const viewOf = (row: FormRow): RoutingFormView => {
    const form = formOf(row);
    return {
      id: row.id,
      slug: row.slug,
      title: row.title,
      description: row.description,
      active: row.active,
      fields: form.fields,
      fallback: form.fallback,
      rules: [...form.rules].sort((a, b) => a.position - b.position),
      publicUrl: publicUrlOf(webUrl, row.username, row.slug),
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  };

  async function view(ownerId: string, formId: string): Promise<RoutingFormView> {
    const row = await repository.find(ownerId, formId);
    if (row === null) throw notFound();
    return viewOf(row);
  }

  /** The whole form as it would be after a change: every rule and target still valid. */
  function validated(candidate: unknown): RoutingForm {
    const parsed = routingFormSchema.safeParse(candidate);
    if (!parsed.success) throw invalid(parsed.error);
    return parsed.data;
  }

  /**
   * Event targets must be the owner's own live events, bookable by link (not hidden one-offs);
   * prefill may only fill the event's active questions. `path` names the target in errors.
   */
  async function checkTarget(ownerId: string, target: RoutingTarget, path: (string | number)[]) {
    if (target.type !== 'event_type') return;
    const event = await repository.findTargetEvent(ownerId, target.eventTypeId);
    if (!usableEvent(event))
      throw fieldError([...path, 'eventTypeId'], 'Choose one of your event types');
    const ids = new Set((await questions.publicFor(event.id)).map((question) => question.id));
    for (const [fieldId, destination] of Object.entries(target.prefill)) {
      if (destination !== 'name' && destination !== 'email' && !ids.has(destination)) {
        throw fieldError([...path, 'prefill', fieldId], 'That question is not on this event');
      }
    }
  }

  async function saved<T>(write: () => Promise<T>): Promise<T> {
    try {
      return await write();
    } catch (error) {
      if (error instanceof UniqueViolationError) throw slugTaken();
      throw error;
    }
  }

  return {
    view,

    async list(ownerId: string): Promise<RoutingFormSummary[]> {
      return (await repository.list(ownerId)).map((row) => ({
        id: row.id,
        slug: row.slug,
        title: row.title,
        active: row.active,
        ruleCount: row.ruleCount,
        submissionCount: row.submissionCount,
        publicUrl: publicUrlOf(webUrl, row.username, row.slug),
      }));
    },

    async create(ownerId: string, input: RoutingFormCreate & { fields: RoutingField[] }) {
      const form = validated({ fields: input.fields, rules: [], fallback: input.fallback });
      await checkTarget(ownerId, form.fallback, ['fallback']);
      const id = await saved(() =>
        repository.create(ownerId, {
          slug: input.slug,
          title: input.title,
          description: input.description ?? null,
          fields: form.fields,
          fallback: form.fallback,
        }),
      );
      logger.info(
        { event: 'routing.form_created', userId: ownerId, formId: id },
        'Routing form created',
      );
      return view(ownerId, id);
    },

    async patch(ownerId: string, formId: string, input: RoutingFormPatch) {
      const { form } = await load(ownerId, formId);
      const next = validated({ ...form, fallback: input.fallback ?? form.fallback });
      if (input.fallback !== undefined) await checkTarget(ownerId, next.fallback, ['fallback']);
      const changed = await saved(() =>
        repository.update(ownerId, formId, { ...input, fallback: input.fallback && next.fallback }),
      );
      if (!changed) throw notFound();
      return view(ownerId, formId);
    },

    async remove(ownerId: string, formId: string): Promise<void> {
      if (!(await repository.remove(ownerId, formId))) throw notFound();
    },

    /** The whole field list. Removing a field rules still use is refused, naming them. */
    async setFields(ownerId: string, formId: string, fields: RoutingField[]) {
      const { form } = await load(ownerId, formId);
      const kept = new Set(fields.map((field) => field.id));
      const removed = new Set(form.fields.map((field) => field.id).filter((id) => !kept.has(id)));
      const inUse = usersOf(form, removed);
      if (inUse !== null) {
        throw new AppError(
          ErrorCode.FIELD_IN_USE,
          409,
          'Rules still use this field: change or delete them first',
          { details: inUse },
        );
      }
      // A changed type or option list must still fit every rule.
      const next = validated({ ...form, fields });
      await repository.update(ownerId, formId, { fields: next.fields });
      return view(ownerId, formId);
    },

    async addRule(ownerId: string, formId: string, input: RoutingRuleCreate) {
      const { form } = await load(ownerId, formId);
      const position = Math.max(-1, ...form.rules.map((rule) => rule.position)) + 1;
      const next = validated({
        ...form,
        rules: [...form.rules, { ...input, id: NEW_RULE, position }],
      });
      const rule = next.rules.find((candidate) => candidate.id === NEW_RULE);
      if (rule === undefined) throw notFound();
      await checkTarget(ownerId, rule.target, ['target']);
      if (!(await repository.addRule(ownerId, formId, rule))) throw notFound();
      return view(ownerId, formId);
    },

    async patchRule(ownerId: string, formId: string, ruleId: string, input: RoutingRulePatch) {
      const { form } = await load(ownerId, formId);
      if (!form.rules.some((rule) => rule.id === ruleId)) throw notFound();
      const next = validated({
        ...form,
        rules: form.rules.map((rule) => (rule.id === ruleId ? { ...rule, ...input } : rule)),
      });
      const rule = next.rules.find((candidate) => candidate.id === ruleId);
      if (rule === undefined) throw notFound();
      if (input.target !== undefined) await checkTarget(ownerId, rule.target, ['target']);
      await repository.updateRule(ownerId, formId, ruleId, {
        ...(input.match === undefined ? {} : { match: rule.match }),
        ...(input.conditions === undefined ? {} : { conditions: rule.conditions }),
        ...(input.target === undefined ? {} : { target: rule.target }),
      });
      return view(ownerId, formId);
    },

    async deleteRule(ownerId: string, formId: string, ruleId: string) {
      if (!(await repository.deleteRule(ownerId, formId, ruleId))) throw notFound();
      return view(ownerId, formId);
    },

    async reorder(ownerId: string, formId: string, ids: readonly string[]) {
      const done = await repository.reorder(ownerId, formId, ids);
      if (done === null) {
        if ((await repository.find(ownerId, formId)) === null) throw notFound();
        throw fieldError(['ids'], 'Send every rule of the form exactly once');
      }
      return view(ownerId, formId);
    },

    /** The test panel: where these answers would go, with the trace. Nothing is stored. */
    async test(
      ownerId: string,
      formId: string,
      answers: Record<string, unknown>,
    ): Promise<RoutingTestResult> {
      const { form } = await load(ownerId, formId);
      return evaluate(form, answers);
    },

    async stats(ownerId: string, formId: string): Promise<RoutingStats> {
      await load(ownerId, formId);
      const rows = await repository.stats(formId);
      const total = rows.reduce((sum, row) => sum + row.submissions, 0);
      const booked = rows.reduce((sum, row) => sum + row.bookings, 0);
      const toEvents = rows
        .filter((row) => row.targetType === 'EVENT_TYPE')
        .reduce((sum, row) => sum + row.submissions, 0);
      return { total, booked, conversion: toEvents === 0 ? 0 : booked / toEvents, rows };
    },

    /** Every submission (newest first, capped) with one column per field, by its label. */
    async csv(ownerId: string, formId: string): Promise<{ slug: string; body: string }> {
      const { row, form } = await load(ownerId, formId);
      const submissions = await repository.submissions(formId, CSV_MAX_ROWS);
      const header = csvLine([
        'Submitted at',
        'Rule',
        'Target',
        'Booked',
        'Booking',
        ...form.fields.map((field) => field.label),
      ]);
      const lines = submissions.map((submission) => {
        const answers = (submission.answers ?? {}) as Record<string, unknown>;
        return csvLine([
          toIsoUtc(submission.createdAt),
          submission.position === null ? 'Fallback' : `Rule ${String(submission.position + 1)}`,
          submission.targetType,
          submission.bookingUid !== null,
          submission.bookingUid,
          ...form.fields.map((field) => {
            const value = answers[field.id];
            return Array.isArray(value)
              ? value.map(String)
              : (value as string | number | undefined);
          }),
        ]);
      });
      return { slug: row.slug, body: UTF8_BOM + header + lines.join('') };
    },
  };
}

export type RoutingService = ReturnType<typeof createRoutingService>;
