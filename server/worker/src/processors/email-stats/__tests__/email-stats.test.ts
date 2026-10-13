import { describe, expect, it, vi } from 'vitest';

import { NO_SIGNALS } from '@scheduler/email-engine';
import type { AlertSignals } from '@scheduler/email-engine';

import { fixedClock } from '../../../lib/clock';
import { domainSignals } from '../domain-signals';
import { createEmailStats, utcRollupDays } from '../email-stats';
import type { EmailStatsRepository, StoredAlert } from '../email-stats';

const NOW = Date.UTC(2026, 9, 13, 0, 10);
const HOUR = 3_600_000;

function setup({
  signals = NO_SIGNALS,
  open = [] as StoredAlert[],
  lastNotified = {},
} = {}) {
  let nextId = 0;
  const repository: EmailStatsRepository = {
    rollup: vi.fn(() => Promise.resolve(3)),
    signals: vi.fn(() => Promise.resolve(signals)),
    openAlerts: vi.fn(() => Promise.resolve(open)),
    lastNotified: vi.fn(() => Promise.resolve(lastNotified)),
    openAlert: vi.fn(() => Promise.resolve(`new-${String((nextId += 1))}`)),
    updateAlert: vi.fn(() => Promise.resolve()),
    resolveAlerts: vi.fn(() => Promise.resolve()),
  };
  const notify = vi.fn(() => Promise.resolve());
  const logger = { info: vi.fn(), warn: vi.fn() };
  const stats = createEmailStats({ repository, notify, clock: fixedClock(NOW), logger });
  return { stats, repository, notify, logger };
}

const bouncing: AlertSignals = { ...NO_SIGNALS, sent24h: 40, hardBounces24h: 5 };

describe('email stats rollup (Phase 10 M7)', () => {
  it('recomputes yesterday and today in UTC', async () => {
    const { stats, repository } = setup();

    await stats.rollup();

    expect(utcRollupDays(NOW)).toEqual(['2026-10-12', '2026-10-13']);
    expect(repository.rollup).toHaveBeenCalledWith(['2026-10-12', '2026-10-13']);
  });

  it('opens an alert and notifies the owner when a rule fires', async () => {
    const { stats, repository, notify } = setup({ signals: bouncing });

    const result = await stats.rollup();

    expect(repository.openAlert).toHaveBeenCalledWith({
      key: 'bounce_rate',
      severity: 'CRITICAL',
      detail: expect.objectContaining({ sent: 40, hardBounces: 5 }),
      notifiedAt: NOW,
    });
    expect(notify).toHaveBeenCalledWith({
      id: 'new-1',
      key: 'bounce_rate',
      severity: 'CRITICAL',
      detail: expect.objectContaining({ sent: 40 }),
    });
    expect(result).toEqual({ days: 3, opened: 1, updated: 0, resolved: 0, notified: 1 });
  });

  it('keeps the open alert without a duplicate or a second notice', async () => {
    const { stats, repository, notify } = setup({
      signals: bouncing,
      open: [
        {
          id: 'a1',
          key: 'bounce_rate',
          severity: 'CRITICAL',
          cleanRuns: 0,
          notifiedAt: NOW - HOUR,
        },
      ],
    });

    await stats.rollup();

    expect(repository.openAlert).not.toHaveBeenCalled();
    expect(repository.updateAlert).toHaveBeenCalledWith('a1', {
      severity: 'CRITICAL',
      detail: expect.objectContaining({ sent: 40 }),
      cleanRuns: 0,
    });
    expect(notify).not.toHaveBeenCalled();
  });

  it('resolves after the second clean evaluation', async () => {
    const open: StoredAlert = {
      id: 'a1',
      key: 'bounce_rate',
      severity: 'CRITICAL',
      cleanRuns: 0,
      notifiedAt: NOW,
    };
    const first = setup({ open: [open] });
    const second = setup({ open: [{ ...open, cleanRuns: 1 }] });

    await first.stats.rollup();
    await second.stats.rollup();

    expect(first.repository.updateAlert).toHaveBeenCalledWith('a1', {
      severity: 'CRITICAL',
      cleanRuns: 1,
    });
    expect(first.repository.resolveAlerts).not.toHaveBeenCalled();
    expect(second.repository.resolveAlerts).toHaveBeenCalledWith(['a1'], NOW);
  });

  it('notifies an escalation and stamps it', async () => {
    const { stats, repository, notify } = setup({
      signals: { ...NO_SIGNALS, deferredCount: 3, oldestDeferredAgeMs: 13 * HOUR },
      open: [
        {
          id: 'a1',
          key: 'deferred_backlog',
          severity: 'WARNING',
          cleanRuns: 0,
          notifiedAt: NOW - HOUR,
        },
      ],
    });

    await stats.rollup();

    expect(repository.updateAlert).toHaveBeenCalledWith(
      'a1',
      expect.objectContaining({ severity: 'CRITICAL', notifiedAt: NOW }),
    );
    expect(notify).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'a1', severity: 'CRITICAL' }),
    );
  });

  it('keeps going when a notification fails (the alert is stored; the banner shows it)', async () => {
    const { stats, notify, logger } = setup({ signals: bouncing });
    notify.mockRejectedValueOnce(new Error('SMTP down'));

    await expect(stats.rollup()).resolves.toMatchObject({ opened: 1 });
    expect(logger.warn).toHaveBeenCalled();
  });
});

describe('domainSignals', () => {
  it('reads failing DNS records, the DKIM self-check and blocklist checks', () => {
    expect(
      domainSignals([
        {
          domain: 'example.com',
          checks: {
            spf: { status: 'pass', detail: '' },
            dmarc: { status: 'fail', detail: 'missing' },
            ptr: { status: 'warn', detail: '' },
            dkim: { status: 'pass', detail: '' },
            'self-test': { status: 'fail', detail: 'mismatch' },
            'blocklist:zen.spamhaus.org': { status: 'fail', detail: 'listed' },
            'blocklist:bl.spamcop.net': { status: 'pass', detail: '' },
          },
        },
      ]),
    ).toEqual({
      dnsFailing: [{ domain: 'example.com', records: ['dmarc'] }],
      dkimSelfCheckOk: false,
      blocklists: [
        { zone: 'zen.spamhaus.org', listed: true },
        { zone: 'bl.spamcop.net', listed: false },
      ],
    });
  });

  it('knows nothing about domains never checked', () => {
    expect(domainSignals([{ domain: 'example.com', checks: null }])).toEqual({
      dnsFailing: [],
      dkimSelfCheckOk: null,
      blocklists: [],
    });
  });
});

describe('maintenance routing', () => {
  it('hands the rollup job to the stats handler', async () => {
    const { createMaintenanceProcessor } = await import('../../maintenance');
    const emailStats = { rollup: vi.fn(() => Promise.resolve({})) };
    const processor = createMaintenanceProcessor({} as never, { emailStats });

    await processor(
      { name: 'email-stats-rollup', data: {} } as never,
      { logger: { warn: vi.fn() } } as never,
    );

    expect(emailStats.rollup).toHaveBeenCalled();
  });
});
