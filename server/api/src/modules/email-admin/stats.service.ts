import { describeAlert } from '@scheduler/shared';
import type { EmailAlertView, EmailStatsQuery, EmailStatsRow } from '@scheduler/shared';

import type { AlertRow, StatsRepository, StatsTotalsRow } from './stats.repository';

const keyOf = (key: StatsTotalsRow['key']) =>
  key instanceof Date ? key.toISOString().slice(0, 10) : key;

function alertOf(row: AlertRow): EmailAlertView {
  const detail =
    typeof row.detail === 'object' && row.detail !== null
      ? (row.detail as Record<string, unknown>)
      : {};
  return {
    id: row.id,
    key: row.key,
    severity: row.severity,
    ...describeAlert(row.key, detail),
    openedAt: row.openedAt.toISOString(),
    resolvedAt: row.resolvedAt?.toISOString() ?? null,
  };
}

/** Phase 10 M7: the overview's numbers (UTC days) and alerts. */
export function createStatsService({ repository }: { repository: StatsRepository }) {
  return {
    async stats({ from, to, groupBy }: EmailStatsQuery): Promise<EmailStatsRow[]> {
      const rows = await repository.totals(groupBy, from, to);
      return rows.map(({ key, ...counts }) => ({ key: keyOf(key), ...counts }));
    },

    async alerts(state: 'open' | 'resolved'): Promise<EmailAlertView[]> {
      return (await repository.alerts(state)).map(alertOf);
    },
  };
}

export type StatsService = ReturnType<typeof createStatsService>;
