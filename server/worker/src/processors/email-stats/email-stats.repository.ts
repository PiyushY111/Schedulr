import { Prisma } from '@scheduler/db';
import type { AlertSignals, LastNotified } from '@scheduler/email-engine';
import { fromDbInstant, toDbInstant } from '@scheduler/scheduling';

import type { Database } from '../../lib/db';

import { domainSignals } from './domain-signals';
import type { EmailStatsRepository, StoredAlert } from './email-stats';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
/** "Send test" mail says nothing about deliverability. */
const EXCLUDED = Prisma.sql`m.category <> 'TEST'`;

/**
 * One UTC day's rows, recomputed from the events: re-running it gives the same numbers (the
 * upsert replaces them). `delivered` = accepted and not bounced or complained about since.
 */
export const rollupDayQuery = (day: string): Prisma.Sql => Prisma.sql`
  INSERT INTO email_daily_stats
    (date, provider_group, category, queued, sent, delivered, deferred, bounced, complained, opened, clicked)
  SELECT
    ${day}::date,
    COALESCE(m.provider_group, 'other'),
    m.category,
    count(*) FILTER (WHERE e.type = 'QUEUED'),
    count(*) FILTER (WHERE e.type = 'SENT'),
    count(*) FILTER (WHERE e.type = 'SENT' AND m.status = 'SENT'),
    count(*) FILTER (WHERE e.type = 'DEFERRED'),
    count(*) FILTER (WHERE e.type IN ('BOUNCED_SYNC', 'BOUNCED_ASYNC')),
    count(*) FILTER (WHERE e.type = 'COMPLAINED'),
    count(*) FILTER (WHERE e.type = 'OPENED'),
    count(*) FILTER (WHERE e.type = 'CLICKED')
  FROM email_events e
  JOIN email_messages m ON m.id = e.message_id
  WHERE e.created_at >= (${day}::date AT TIME ZONE 'UTC')
    AND e.created_at < ((${day}::date + 1) AT TIME ZONE 'UTC')
    AND ${EXCLUDED}
  GROUP BY 2, 3
  ON CONFLICT (date, provider_group, category) DO UPDATE SET
    queued = EXCLUDED.queued,
    sent = EXCLUDED.sent,
    delivered = EXCLUDED.delivered,
    deferred = EXCLUDED.deferred,
    bounced = EXCLUDED.bounced,
    complained = EXCLUDED.complained,
    opened = EXCLUDED.opened,
    clicked = EXCLUDED.clicked`;

interface CountsRow {
  sent24h: bigint;
  hard24h: bigint;
  delivered7d: bigint;
  complaints7d: bigint;
}

const cleanRunsOf = (detail: unknown): number => {
  const value = (detail as { cleanRuns?: unknown } | null)?.cleanRuns;
  return typeof value === 'number' ? value : 0;
};

const asJson = (value: Record<string, unknown>) => value as Prisma.InputJsonValue;

/** Prisma side of the Phase 10 M7 stats rollup and alerts. */
/**
 * `ourIps`: the sending IP(s) (MAILER_PUBLIC_IP). DMARC rows from other sources are spoofing or
 * forwarding, not our DKIM failing (Phase 10 M10), so they are left out; empty = every row (dev).
 */
export function createEmailStatsRepository(
  prisma: Database,
  ourIps: readonly string[] = [],
): EmailStatsRepository {
  return {
    async rollup(days) {
      let rows = 0;
      for (const day of days) rows += await prisma.$executeRaw(rollupDayQuery(day));
      return rows;
    },

    async signals(now) {
      const since24h = toDbInstant(now - DAY_MS);
      const since7d = toDbInstant(now - 7 * DAY_MS);
      const since3d = toDbInstant(now - 3 * DAY_MS);
      const [counts] = await prisma.$queryRaw<CountsRow[]>(Prisma.sql`
        SELECT
          count(*) FILTER (WHERE e.type = 'SENT' AND e.created_at >= ${since24h}) AS "sent24h",
          count(*) FILTER (WHERE e.type IN ('BOUNCED_SYNC', 'BOUNCED_ASYNC')
            AND e.detail->>'bounce' = 'hard' AND e.created_at >= ${since24h}) AS "hard24h",
          count(*) FILTER (WHERE e.type = 'SENT' AND m.status = 'SENT') AS "delivered7d",
          count(*) FILTER (WHERE e.type = 'COMPLAINED') AS "complaints7d"
        FROM email_events e
        JOIN email_messages m ON m.id = e.message_id
        WHERE e.created_at >= ${since7d} AND ${EXCLUDED}`);
      const [deferred, oldest, dmarc, domains] = await Promise.all([
        prisma.emailMessage.count({ where: { status: 'DEFERRED' } }),
        prisma.emailMessage.findFirst({
          where: { status: 'DEFERRED' },
          orderBy: { firstAttemptAt: 'asc' },
          select: { firstAttemptAt: true, createdAt: true },
        }),
        prisma.dmarcRecord.groupBy({
          by: ['dkimResult'],
          where: {
            report: { beginAt: { gte: since3d } },
            ...(ourIps.length === 0 ? {} : { sourceIp: { in: [...ourIps] } }),
          },
          _sum: { count: true },
        }),
        prisma.emailDomain.findMany({ select: { domain: true, checks: true } }),
      ]);
      const total = dmarc.reduce((sum, row) => sum + (row._sum.count ?? 0), 0);
      const passed = dmarc.find((row) => row.dkimResult === 'pass')?._sum.count ?? 0;
      const oldestAt = oldest?.firstAttemptAt ?? oldest?.createdAt ?? null;
      const signals: AlertSignals = {
        sent24h: Number(counts?.sent24h ?? 0),
        hardBounces24h: Number(counts?.hard24h ?? 0),
        delivered7d: Number(counts?.delivered7d ?? 0),
        complaints7d: Number(counts?.complaints7d ?? 0),
        deferredCount: deferred,
        oldestDeferredAgeMs: oldestAt === null ? null : Math.max(0, now - fromDbInstant(oldestAt)),
        dmarcDkim: { total, failed: total - passed },
        ...domainSignals(domains),
      };
      return signals;
    },

    async openAlerts(): Promise<StoredAlert[]> {
      const rows = await prisma.emailAlert.findMany({ where: { resolvedAt: null } });
      return rows.map((row) => ({
        id: row.id,
        key: row.key,
        severity: row.severity,
        cleanRuns: cleanRunsOf(row.detail),
        notifiedAt: row.notifiedAt === null ? null : fromDbInstant(row.notifiedAt),
      }));
    },

    async lastNotified(): Promise<LastNotified> {
      const rows = await prisma.emailAlert.findMany({
        where: { notifiedAt: { not: null } },
        orderBy: [{ key: 'asc' }, { notifiedAt: 'desc' }],
        distinct: ['key'],
        select: { key: true, notifiedAt: true, severity: true },
      });
      return Object.fromEntries(
        rows.map((row) => [
          row.key,
          {
            at: row.notifiedAt === null ? 0 : fromDbInstant(row.notifiedAt),
            severity: row.severity,
          },
        ]),
      );
    },

    async openAlert({ key, severity, detail, notifiedAt }) {
      const row = await prisma.emailAlert.create({
        data: {
          key,
          severity,
          detail: asJson({ ...detail, cleanRuns: 0 }),
          notifiedAt: notifiedAt === null ? null : toDbInstant(notifiedAt),
        },
        select: { id: true },
      });
      return row.id;
    },

    async updateAlert(id, { severity, detail, cleanRuns, notifiedAt }) {
      const current = await prisma.emailAlert.findUnique({
        where: { id },
        select: { detail: true },
      });
      const base = detail ?? ((current?.detail ?? {}) as Record<string, unknown>);
      await prisma.emailAlert.update({
        where: { id },
        data: {
          severity,
          detail: asJson({ ...base, cleanRuns }),
          ...(notifiedAt === undefined ? {} : { notifiedAt: toDbInstant(notifiedAt) }),
        },
      });
    },

    async resolveAlerts(ids, at) {
      await prisma.emailAlert.updateMany({
        where: { id: { in: [...ids] }, resolvedAt: null },
        data: { resolvedAt: toDbInstant(at) },
      });
    },
  };
}
