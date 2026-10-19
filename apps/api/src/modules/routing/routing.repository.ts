import type { EventKind, EventVisibility, Prisma, RoutingTargetType } from '@scheduler/db';
import { fromDbInstant } from '@scheduler/scheduling';
import type { EpochMs } from '@scheduler/scheduling';

import type { Database } from '../../lib/db';
import { withUniqueViolations } from '../auth/user.repository';

/** A form row with its rules, still raw JSON: the service parses it through the domain schema. */
export interface FormRow {
  id: string;
  ownerId: string;
  slug: string;
  title: string;
  description: string | null;
  fields: unknown;
  fallbackTarget: unknown;
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
  username: string;
  ownerName: string;
  rules: {
    id: string;
    position: number;
    match: 'ALL' | 'ANY';
    conditions: unknown;
    target: unknown;
  }[];
}

export interface FormSummaryRow {
  id: string;
  slug: string;
  title: string;
  active: boolean;
  username: string;
  ruleCount: number;
  submissionCount: number;
}

/** What a target event must be: the owner's, live, bookable by its own link. */
export interface TargetEventRow {
  id: string;
  slug: string;
  active: boolean;
  visibility: EventVisibility;
  kind: EventKind;
}

export interface NewForm {
  slug: string;
  title: string;
  description: string | null;
  fields: unknown;
  fallback: unknown;
}

export interface FormChanges {
  slug?: string | undefined;
  title?: string | undefined;
  description?: string | null | undefined;
  active?: boolean | undefined;
  fallback?: unknown;
  fields?: unknown;
}

export interface RuleData {
  match: 'all' | 'any';
  conditions: unknown;
  target: unknown;
}

export interface NewSubmission {
  formId: string;
  answers: Record<string, unknown>;
  matchedRuleId: string | null;
  targetType: RoutingTargetType;
  targetEventTypeId: string | null;
  tokenHash: string | null;
}

export interface StatsRow {
  ruleId: string | null;
  position: number | null;
  targetType: RoutingTargetType;
  eventTypeId: string | null;
  submissions: number;
  bookings: number;
}

export interface CsvRow {
  createdAt: EpochMs;
  position: number | null;
  targetType: RoutingTargetType;
  bookingUid: string | null;
  answers: unknown;
}

const json = (value: unknown) => value as Prisma.InputJsonValue;
const toMatch = (match: 'all' | 'any') => (match === 'all' ? 'ALL' : 'ANY');

const FORM_SELECT = {
  id: true,
  ownerId: true,
  slug: true,
  title: true,
  description: true,
  fields: true,
  fallbackTarget: true,
  active: true,
  createdAt: true,
  updatedAt: true,
  owner: { select: { username: true, name: true } },
  rules: {
    select: { id: true, position: true, match: true, conditions: true, target: true },
    orderBy: { position: 'asc' },
  },
} as const satisfies Prisma.RoutingFormSelect;

type SelectedForm = Prisma.RoutingFormGetPayload<{ select: typeof FORM_SELECT }>;

const toRow = ({ owner, ...form }: SelectedForm): FormRow => ({
  ...form,
  username: owner.username,
  ownerName: owner.name,
});

/** Rules shift this far up before taking their new places (no position is ever shared). */
const REORDER_OFFSET = 1_000_000;

/** Phase 13 M4: routing forms, rules and submissions. The only Prisma caller of the module. */
export function createRoutingRepository(prisma: Database) {
  /** Serialises structural writes to one form (rule positions) until the transaction ends. */
  const lockForm = async (tx: Prisma.TransactionClient, ownerId: string, formId: string) =>
    (
      await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM routing_forms
        WHERE id = ${formId}::uuid AND owner_id = ${ownerId}::uuid
        FOR UPDATE`
    ).length > 0;

  const find = async (ownerId: string, formId: string): Promise<FormRow | null> => {
    const row = await prisma.routingForm.findFirst({
      where: { id: formId, ownerId },
      select: FORM_SELECT,
    });
    return row === null ? null : toRow(row);
  };

  return {
    find,

    async list(ownerId: string): Promise<FormSummaryRow[]> {
      const rows = await prisma.routingForm.findMany({
        where: { ownerId },
        select: {
          id: true,
          slug: true,
          title: true,
          active: true,
          owner: { select: { username: true } },
          _count: { select: { rules: true, submissions: true } },
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });
      return rows.map(({ owner, _count, ...row }) => ({
        ...row,
        username: owner.username,
        ruleCount: _count.rules,
        submissionCount: _count.submissions,
      }));
    },

    /** An active form of an owner who has a public page (verified, not a co-host). */
    async findPublic(username: string, slug: string): Promise<FormRow | null> {
      const row = await prisma.routingForm.findFirst({
        where: {
          slug,
          active: true,
          owner: { username, emailVerifiedAt: { not: null }, role: 'OWNER', deactivatedAt: null },
        },
        select: FORM_SELECT,
      });
      return row === null ? null : toRow(row);
    },

    /** @throws UniqueViolationError when the owner already has the slug. */
    async create(ownerId: string, form: NewForm): Promise<string> {
      const created = await withUniqueViolations(() =>
        prisma.routingForm.create({
          data: {
            ownerId,
            slug: form.slug,
            title: form.title,
            description: form.description,
            fields: json(form.fields),
            fallbackTarget: json(form.fallback),
          },
          select: { id: true },
        }),
      );
      return created.id;
    },

    /** False when the form is not the owner's. @throws UniqueViolationError (slug). */
    async update(ownerId: string, formId: string, changes: FormChanges): Promise<boolean> {
      const { count } = await withUniqueViolations(() =>
        prisma.routingForm.updateMany({
          where: { id: formId, ownerId },
          data: {
            ...(changes.slug === undefined ? {} : { slug: changes.slug }),
            ...(changes.title === undefined ? {} : { title: changes.title }),
            ...(changes.description === undefined ? {} : { description: changes.description }),
            ...(changes.active === undefined ? {} : { active: changes.active }),
            ...(changes.fallback === undefined ? {} : { fallbackTarget: json(changes.fallback) }),
            ...(changes.fields === undefined ? {} : { fields: json(changes.fields) }),
          },
        }),
      );
      return count > 0;
    },

    async remove(ownerId: string, formId: string): Promise<boolean> {
      const { count } = await prisma.routingForm.deleteMany({ where: { id: formId, ownerId } });
      return count > 0;
    },

    /** Appended after the last rule, under the form lock. False when the form is not the owner's. */
    addRule: (ownerId: string, formId: string, rule: RuleData) =>
      prisma.$transaction(async (tx) => {
        if (!(await lockForm(tx, ownerId, formId))) return false;
        const last = await tx.routingRule.aggregate({
          where: { formId },
          _max: { position: true },
        });
        await tx.routingRule.create({
          data: {
            formId,
            position: (last._max.position ?? -1) + 1,
            match: toMatch(rule.match),
            conditions: json(rule.conditions),
            target: json(rule.target),
          },
        });
        return true;
      }),

    async updateRule(
      ownerId: string,
      formId: string,
      ruleId: string,
      rule: Partial<RuleData>,
    ): Promise<boolean> {
      const { count } = await prisma.routingRule.updateMany({
        where: { id: ruleId, formId, form: { ownerId } },
        data: {
          ...(rule.match === undefined ? {} : { match: toMatch(rule.match) }),
          ...(rule.conditions === undefined ? {} : { conditions: json(rule.conditions) }),
          ...(rule.target === undefined ? {} : { target: json(rule.target) }),
        },
      });
      return count > 0;
    },

    async deleteRule(ownerId: string, formId: string, ruleId: string): Promise<boolean> {
      const { count } = await prisma.routingRule.deleteMany({
        where: { id: ruleId, formId, form: { ownerId } },
      });
      return count > 0;
    },

    /**
     * Phase 3's reorder, for rules: under the form lock, `ids` must be exactly the form's rules;
     * then every position is set from the array order. Two statements so the unique
     * (form, position) index never sees two rules on one place. Null: wrong id set or not found.
     */
    reorder: (ownerId: string, formId: string, ids: readonly string[]) =>
      prisma.$transaction(async (tx) => {
        if (!(await lockForm(tx, ownerId, formId))) return null;
        const current = await tx.routingRule.findMany({ where: { formId }, select: { id: true } });
        const known = new Set(current.map((rule) => rule.id));
        if (ids.length !== known.size || new Set(ids).size !== ids.length) return null;
        if (!ids.every((id) => known.has(id))) return null;
        await tx.$executeRaw`
          UPDATE routing_rules SET position = position + ${REORDER_OFFSET}
          WHERE form_id = ${formId}::uuid`;
        await tx.$executeRaw`
          UPDATE routing_rules AS r
          SET position = (o.ord - 1)::int, updated_at = now()
          FROM unnest(${[...ids]}::uuid[]) WITH ORDINALITY AS o(id, ord)
          WHERE r.id = o.id AND r.form_id = ${formId}::uuid`;
        return true;
      }),

    /** A live event of the owner, as a target (the service decides what may be used). */
    findTargetEvent: (ownerId: string, eventTypeId: string): Promise<TargetEventRow | null> =>
      prisma.eventType.findFirst({
        where: { id: eventTypeId, ownerId, deletedAt: null },
        select: { id: true, slug: true, active: true, visibility: true, kind: true },
      }),

    async insertSubmission(submission: NewSubmission): Promise<void> {
      await prisma.routingSubmission.create({
        data: { ...submission, answers: json(submission.answers) },
      });
    },

    /** Submissions and bookings per (rule, target) of a form. */
    async stats(formId: string): Promise<StatsRow[]> {
      const rows = await prisma.$queryRaw<
        {
          ruleId: string | null;
          position: number | null;
          targetType: RoutingTargetType;
          eventTypeId: string | null;
          submissions: bigint;
          bookings: bigint;
        }[]
      >`
        SELECT s.matched_rule_id AS "ruleId", r.position, s.target_type AS "targetType",
               s.target_event_type_id AS "eventTypeId", count(*) AS submissions,
               count(s.booking_id) AS bookings
        FROM routing_submissions s
        LEFT JOIN routing_rules r ON r.id = s.matched_rule_id
        WHERE s.form_id = ${formId}::uuid
        GROUP BY 1, 2, 3, 4
        ORDER BY r.position NULLS LAST, 3`;
      return rows.map((row) => ({
        ...row,
        submissions: Number(row.submissions),
        bookings: Number(row.bookings),
      }));
    },

    /** Newest first, at most `limit` (the CSV export). */
    async submissions(formId: string, limit: number): Promise<CsvRow[]> {
      const rows = await prisma.routingSubmission.findMany({
        where: { formId },
        select: {
          createdAt: true,
          targetType: true,
          answers: true,
          matchedRule: { select: { position: true } },
          booking: { select: { uid: true } },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit,
      });
      return rows.map((row) => ({
        createdAt: fromDbInstant(row.createdAt),
        position: row.matchedRule?.position ?? null,
        targetType: row.targetType,
        bookingUid: row.booking?.uid ?? null,
        answers: row.answers,
      }));
    },
  };
}

export type RoutingRepository = ReturnType<typeof createRoutingRepository>;
