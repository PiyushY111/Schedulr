import { describe, expect, it, vi } from 'vitest';

import type { StatsRepository } from '../stats.repository';
import { createStatsService } from '../stats.service';

const zero = {
  queued: 0,
  sent: 0,
  delivered: 0,
  deferred: 0,
  bounced: 0,
  complained: 0,
  opened: 0,
  clicked: 0,
};

function setup() {
  const repository: StatsRepository = {
    totals: vi.fn(() =>
      Promise.resolve([
        { key: new Date(Date.UTC(2026, 9, 12)), ...zero, sent: 40, delivered: 35, bounced: 5 },
      ]),
    ),
    alerts: vi.fn(() =>
      Promise.resolve([
        {
          id: 'a1',
          key: 'bounce_rate',
          severity: 'CRITICAL' as const,
          detail: { sent: 40, hardBounces: 5, rate: 0.125, cleanRuns: 1 },
          openedAt: new Date(Date.UTC(2026, 9, 12, 9)),
          resolvedAt: null,
        },
      ]),
    ),
  };
  return { service: createStatsService({ repository }), repository };
}

describe('stats service (Phase 10 M7)', () => {
  it('sums the daily rows by the grouping, days as UTC dates', async () => {
    const { service, repository } = setup();

    const rows = await service.stats({ from: '2026-10-06', to: '2026-10-12', groupBy: 'day' });

    expect(repository.totals).toHaveBeenCalledWith('day', '2026-10-06', '2026-10-12');
    expect(rows).toEqual([{ key: '2026-10-12', ...zero, sent: 40, delivered: 35, bounced: 5 }]);
  });

  it('describes alerts in the owner’s words', async () => {
    const { service, repository } = setup();

    const [alert] = await service.alerts('open');

    expect(repository.alerts).toHaveBeenCalledWith('open');
    expect(alert).toEqual({
      id: 'a1',
      key: 'bounce_rate',
      severity: 'CRITICAL',
      title: 'Bounce rate is high',
      summary: '5 of 40 emails (12.5%) hard-bounced in the last 24 hours.',
      runbook: 'bounce-rate',
      openedAt: '2026-10-12T09:00:00.000Z',
      resolvedAt: null,
    });
  });
});
