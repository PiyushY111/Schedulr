import { Prisma } from '@scheduler/db';

import type { Database } from '../../lib/db';

export type StatsGrouping = 'day' | 'provider' | 'category';

export interface StatsTotalsRow {
  /** The UTC day, provider group or category. */
  key: Date | string;
  queued: number;
  sent: number;
  delivered: number;
  deferred: number;
  bounced: number;
  complained: number;
  opened: number;
  clicked: number;
}

export interface AlertRow {
  id: string;
  key: string;
  severity: 'WARNING' | 'CRITICAL';
  detail: unknown;
  openedAt: Date;
  resolvedAt: Date | null;
}

export interface StatsRepository {
  /** Summed `email_daily_stats` rows of the UTC dates `from`…`to` (both included). */
  totals: (groupBy: StatsGrouping, from: string, to: string) => Promise<StatsTotalsRow[]>;
  alerts: (state: 'open' | 'resolved') => Promise<AlertRow[]>;
}

/** A fixed SQL expression per grouping (never user text). */
const GROUP_EXPRESSION: Record<StatsGrouping, Prisma.Sql> = {
  day: Prisma.sql`to_char(date, 'YYYY-MM-DD')`,
  provider: Prisma.sql`provider_group`,
  category: Prisma.sql`category::text`,
};
const RESOLVED_SHOWN = 50;

/** Phase 10 M7: delivery numbers and alerts (the only Prisma caller for them). */
export function createStatsRepository(prisma: Database): StatsRepository {
  return {
    totals: (groupBy, from, to) =>
      prisma.$queryRaw<StatsTotalsRow[]>(Prisma.sql`
        SELECT ${GROUP_EXPRESSION[groupBy]} AS key,
          sum(queued)::int AS queued, sum(sent)::int AS sent, sum(delivered)::int AS delivered,
          sum(deferred)::int AS deferred, sum(bounced)::int AS bounced,
          sum(complained)::int AS complained, sum(opened)::int AS opened, sum(clicked)::int AS clicked
        FROM email_daily_stats
        WHERE date BETWEEN ${from}::date AND ${to}::date
        GROUP BY 1
        ORDER BY 1`),

    alerts: (state) =>
      prisma.emailAlert.findMany({
        where: { resolvedAt: state === 'open' ? null : { not: null } },
        orderBy:
          state === 'open' ? [{ severity: 'desc' }, { openedAt: 'desc' }] : { resolvedAt: 'desc' },
        ...(state === 'open' ? {} : { take: RESOLVED_SHOWN }),
        select: {
          id: true,
          key: true,
          severity: true,
          detail: true,
          openedAt: true,
          resolvedAt: true,
        },
      }),
  };
}
