import { ensureDefaultSchedule, Prisma } from '@scheduler/db';
import type { ScheduleUpdate, WeeklyRule } from '@scheduler/shared';

import { lockOwner } from '../../lib/db';
import type { Database } from '../../lib/db';
import { translateDbError } from '../../lib/db-errors';
import { defined } from '../../lib/defined';
import type { Logger } from '../../lib/logger';

export interface ScheduleRecord {
  id: string;
  name: string;
  timeZone: string;
  isDefault: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface ScheduleSummaryRecord extends ScheduleRecord {
  ruleCount: number;
  usedBy: number;
}

export interface ScheduleWithRulesRecord extends ScheduleRecord {
  rules: WeeklyRule[];
}

export interface NewSchedule {
  name: string;
  timeZone: string;
  rules: readonly WeeklyRule[];
}

const isUniqueViolation = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';

export type DeleteOutcome = 'deleted' | 'not-found' | 'is-default';

/** Every method is scoped by `ownerId`: another owner's schedule behaves as missing. */
export interface ScheduleRepository {
  ensureDefault(ownerId: string, timeZone: string): Promise<boolean>;
  list(ownerId: string): Promise<ScheduleSummaryRecord[]>;
  findById(ownerId: string, id: string): Promise<ScheduleWithRulesRecord | null>;
  /** Becomes the default when the owner has none. */
  create(ownerId: string, schedule: NewSchedule): Promise<ScheduleRecord>;
  update(ownerId: string, id: string, patch: ScheduleUpdate): Promise<ScheduleRecord | null>;
  /** Deletes and inserts in one transaction; @throws ValidationError on overlap (23P01). */
  replaceRules(
    ownerId: string,
    id: string,
    rules: readonly WeeklyRule[],
  ): Promise<WeeklyRule[] | null>;
  setDefault(ownerId: string, id: string): Promise<ScheduleRecord | null>;
  delete(ownerId: string, id: string): Promise<DeleteOutcome>;
}

const SCHEDULE_FIELDS = {
  id: true,
  name: true,
  timeZone: true,
  isDefault: true,
  createdAt: true,
  updatedAt: true,
} as const satisfies Prisma.ScheduleSelect;

const RULE_FIELDS = { weekday: true, startMinute: true, endMinute: true } as const;
const RULE_ORDER = [
  { weekday: 'asc' },
  { startMinute: 'asc' },
] as const satisfies Prisma.AvailabilityRuleOrderByWithRelationInput[];

export function createScheduleRepository(prisma: Database, logger?: Logger): ScheduleRepository {
  const owned = (tx: Prisma.TransactionClient, ownerId: string, id: string) =>
    tx.schedule.findFirst({ where: { id, ownerId }, select: SCHEDULE_FIELDS });

  const createLocked = (ownerId: string, { name, timeZone, rules }: NewSchedule) =>
    prisma.$transaction(async (tx) => {
      await lockOwner(tx, ownerId);
      const hasDefault = (await tx.schedule.count({ where: { ownerId, isDefault: true } })) > 0;
      return tx.schedule.create({
        data: { ownerId, name, timeZone, isDefault: !hasDefault, rules: { create: [...rules] } },
        select: SCHEDULE_FIELDS,
      });
    });

  return {
    ensureDefault: (ownerId, timeZone) => ensureDefaultSchedule(prisma, ownerId, timeZone),

    async list(ownerId) {
      const [schedules, uses, unassigned] = await Promise.all([
        prisma.schedule.findMany({
          where: { ownerId },
          select: { ...SCHEDULE_FIELDS, _count: { select: { rules: true } } },
          orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
        }),
        prisma.eventTypeSettings.groupBy({
          by: ['scheduleId'],
          where: { scheduleId: { not: null }, eventType: { ownerId, deletedAt: null } },
          _count: { _all: true },
        }),
        // Event types without a schedule use the default one.
        prisma.eventTypeSettings.count({
          where: { scheduleId: null, eventType: { ownerId, deletedAt: null } },
        }),
      ]);
      const usedBy = new Map(uses.map((use) => [use.scheduleId, use._count._all]));
      return schedules.map(({ _count, ...schedule }) => ({
        ...schedule,
        ruleCount: _count.rules,
        usedBy: (usedBy.get(schedule.id) ?? 0) + (schedule.isDefault ? unassigned : 0),
      }));
    },

    findById: (ownerId, id) =>
      prisma.schedule.findFirst({
        where: { id, ownerId },
        select: { ...SCHEDULE_FIELDS, rules: { select: RULE_FIELDS, orderBy: RULE_ORDER } },
      }),

    async create(ownerId, schedule) {
      try {
        return await createLocked(ownerId, schedule);
      } catch (error) {
        // Signup's ensureDefault (not under the lock) won the default: retry as a non-default.
        if (!isUniqueViolation(error)) throw error;
        return createLocked(ownerId, schedule);
      }
    },

    async update(ownerId, id, patch) {
      const { count } = await prisma.schedule.updateMany({
        where: { id, ownerId },
        data: defined(patch),
      });
      // Phase 4: invalidate slot cache
      return count === 0 ? null : owned(prisma, ownerId, id);
    },

    async replaceRules(ownerId, id, rules) {
      try {
        return await prisma.$transaction(async (tx) => {
          // Concurrent replaces would otherwise miss each other's inserts and merge rule sets.
          await lockOwner(tx, ownerId);
          if ((await owned(tx, ownerId, id)) === null) return null;
          await tx.availabilityRule.deleteMany({ where: { scheduleId: id } });
          await tx.availabilityRule.createMany({
            data: rules.map((rule) => ({ ...rule, scheduleId: id })),
          });
          await tx.schedule.update({ where: { id }, data: { updatedAt: new Date() } });
          // Phase 4: invalidate slot cache
          return tx.availabilityRule.findMany({
            where: { scheduleId: id },
            select: RULE_FIELDS,
            orderBy: RULE_ORDER,
          });
        });
      } catch (error) {
        throw translateDbError(error, logger);
      }
    },

    setDefault: (ownerId, id) =>
      prisma.$transaction(async (tx) => {
        await lockOwner(tx, ownerId);
        const target = await owned(tx, ownerId, id);
        if (target === null) return null;
        if (target.isDefault) return target;
        // Unset first: the partial unique index allows only one default at any moment.
        await tx.schedule.updateMany({
          where: { ownerId, isDefault: true },
          data: { isDefault: false },
        });
        // Phase 4: invalidate slot cache
        return tx.schedule.update({
          where: { id },
          data: { isDefault: true },
          select: SCHEDULE_FIELDS,
        });
      }),

    delete: (ownerId, id) =>
      prisma.$transaction(async (tx): Promise<DeleteOutcome> => {
        await lockOwner(tx, ownerId);
        const target = await owned(tx, ownerId, id);
        if (target === null) return 'not-found';
        if (target.isDefault) return 'is-default';
        // Settings pointing here fall back to the default (FK ON DELETE SET NULL).
        await tx.schedule.delete({ where: { id } });
        // Phase 4: invalidate slot cache
        return 'deleted';
      }),
  };
}
