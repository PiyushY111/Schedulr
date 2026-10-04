import type { GlobalRuleType, Prisma } from '@scheduler/db';
import { parseStoredRule } from '@scheduler/shared';
import type { GlobalRuleView } from '@scheduler/shared';

import type { Database } from '../../lib/db';
import { translateDbError } from '../../lib/db-errors';
import type { Logger } from '../../lib/logger';

const RULE_FIELDS = { id: true, type: true, config: true, active: true, position: true } as const;

export interface GlobalRuleRow {
  id: string;
  type: GlobalRuleType;
  /** Raw JSON: the service validates it with the shared globalRuleSchema (Phase 9 M4). */
  config: unknown;
  active: boolean;
  position: number;
}

export interface NewGlobalRule {
  type: GlobalRuleType;
  config: Prisma.InputJsonObject;
  active?: boolean;
  position?: number;
}

export type GlobalRulePatch = Partial<Pick<NewGlobalRule, 'config' | 'active' | 'position'>>;

/**
 * Stored rows → validated views. A row whose JSON no longer matches the shared schema is logged
 * and skipped: a bad rule must never break slot generation.
 */
export function toRuleViews(rows: readonly GlobalRuleRow[], logger?: Logger): GlobalRuleView[] {
  return rows.flatMap((row) => {
    const rule = parseStoredRule(row.type, row.config);
    if (rule === null) {
      logger?.warn(
        { ruleId: row.id, type: row.type },
        'Skipping a global rule with invalid config',
      );
      return [];
    }
    return [{ ...rule, id: row.id, active: row.active, position: row.position }];
  });
}

/**
 * Owner-wide scheduling rules (Phase 9). One rule per type per owner except focus blocks: the
 * partial unique index decides, and a clash surfaces as 409 CONFLICT.
 */
export function createGlobalRuleRepository(prisma: Database, logger?: Logger) {
  const guarded = async <T>(write: () => Promise<T>): Promise<T> => {
    try {
      return await write();
    } catch (error) {
      throw translateDbError(error, logger);
    }
  };

  return {
    list: (ownerId: string): Promise<GlobalRuleRow[]> =>
      prisma.globalRule.findMany({
        where: { ownerId },
        select: RULE_FIELDS,
        orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
      }),

    /** Every valid rule, in position order (invalid stored JSON skipped and logged). */
    views: async (ownerId: string): Promise<GlobalRuleView[]> =>
      toRuleViews(
        await prisma.globalRule.findMany({
          where: { ownerId },
          select: RULE_FIELDS,
          orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
        }),
        logger,
      ),

    /** One rule of the owner, raw (null when missing or someone else's). */
    find: (ownerId: string, id: string): Promise<GlobalRuleRow | null> =>
      prisma.globalRule.findFirst({ where: { id, ownerId }, select: RULE_FIELDS }),

    /** What the slot engine applies (Phase 9 M5). */
    listActive: (ownerId: string): Promise<GlobalRuleRow[]> =>
      prisma.globalRule.findMany({
        where: { ownerId, active: true },
        select: RULE_FIELDS,
        orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
      }),

    create: (ownerId: string, rule: NewGlobalRule): Promise<GlobalRuleRow> =>
      guarded(() => prisma.globalRule.create({ data: { ...rule, ownerId }, select: RULE_FIELDS })),

    /** Null when the rule is not the owner's. */
    update: (ownerId: string, id: string, patch: GlobalRulePatch): Promise<GlobalRuleRow | null> =>
      guarded(async () => {
        const { count } = await prisma.globalRule.updateMany({
          where: { id, ownerId },
          data: patch,
        });
        if (count === 0) return null;
        return prisma.globalRule.findUnique({ where: { id }, select: RULE_FIELDS });
      }),

    /** False when the rule is not the owner's. */
    async remove(ownerId: string, id: string): Promise<boolean> {
      const { count } = await prisma.globalRule.deleteMany({ where: { id, ownerId } });
      return count > 0;
    },
  };
}

export type GlobalRuleRepository = ReturnType<typeof createGlobalRuleRepository>;
