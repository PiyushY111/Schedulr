import type { Logger } from 'pino';

import { evaluateAlertRules, planAlerts } from '@scheduler/email-engine';
import type { AlertSeverity, AlertSignals, LastNotified, OpenAlert } from '@scheduler/email-engine';

import type { Clock } from '../../lib/clock';

export type StoredAlert = OpenAlert;

export interface AlertToNotify {
  id: string;
  key: string;
  severity: AlertSeverity;
  detail: Record<string, unknown>;
}

export interface EmailStatsRepository {
  /** Recomputes the daily rows of these UTC dates from the events; the rows written. */
  rollup: (days: readonly string[]) => Promise<number>;
  signals: (now: number) => Promise<AlertSignals>;
  openAlerts: () => Promise<StoredAlert[]>;
  lastNotified: () => Promise<LastNotified>;
  /** The new alert's id. */
  openAlert: (alert: {
    key: string;
    severity: AlertSeverity;
    detail: Record<string, unknown>;
    notifiedAt: number | null;
  }) => Promise<string>;
  updateAlert: (
    id: string,
    patch: {
      severity: AlertSeverity;
      detail?: Record<string, unknown>;
      cleanRuns: number;
      notifiedAt?: number;
    },
  ) => Promise<void>;
  resolveAlerts: (ids: readonly string[], at: number) => Promise<void>;
}

export interface EmailStatsDeps {
  repository: EmailStatsRepository;
  /** Push + email to the owner (alert-notifier). */
  notify: (alert: AlertToNotify) => Promise<void>;
  clock: Clock;
  logger: Pick<Logger, 'info' | 'warn'>;
}

const DAY_MS = 86_400_000;
const utcDate = (ms: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC' }).format(ms);

/** The UTC dates a rollup recomputes: yesterday (late events) and today. */
export const utcRollupDays = (now: number): string[] => [utcDate(now - DAY_MS), utcDate(now)];

/**
 * Phase 10 M7 `maintenance:email-stats-rollup` (every 15 minutes): yesterday's and today's
 * delivery numbers (idempotent upserts), then the alert rules. One open alert per key; the owner
 * is told on open and on escalation (6 h cooldown per key), and a failed notice never undoes
 * the alert (the in-app banner shows it anyway).
 */
export function createEmailStats({ repository, notify, clock, logger }: EmailStatsDeps) {
  async function tell(alert: AlertToNotify): Promise<boolean> {
    try {
      await notify(alert);
      return true;
    } catch (error) {
      logger.warn(
        { err: error, alertId: alert.id, key: alert.key },
        'Could not notify the owner of an alert',
      );
      return false;
    }
  }

  async function rollup() {
    const now = clock.now();
    const days = await repository.rollup(utcRollupDays(now));
    const [signals, open, lastNotified] = await Promise.all([
      repository.signals(now),
      repository.openAlerts(),
      repository.lastNotified(),
    ]);
    const plan = planAlerts({ open, findings: evaluateAlertRules(signals), lastNotified, now });

    let notified = 0;
    for (const alert of plan.open) {
      const { notify: shouldNotify, ...finding } = alert;
      const id = await repository.openAlert({ ...finding, notifiedAt: shouldNotify ? now : null });
      if (shouldNotify && (await tell({ id, ...finding }))) notified += 1;
    }
    for (const update of plan.update) {
      const { id, notify: shouldNotify, ...patch } = update;
      await repository.updateAlert(id, shouldNotify ? { ...patch, notifiedAt: now } : patch);
      if (
        shouldNotify &&
        (await tell({
          id,
          key: keyOf(open, id),
          severity: patch.severity,
          detail: patch.detail ?? {},
        }))
      ) {
        notified += 1;
      }
    }
    if (plan.resolve.length > 0) await repository.resolveAlerts(plan.resolve, now);

    const result = {
      days,
      opened: plan.open.length,
      updated: plan.update.length,
      resolved: plan.resolve.length,
      notified,
    };
    logger.info(result, 'Email stats rolled up and alerts evaluated');
    return result;
  }

  return { rollup };
}

const keyOf = (open: readonly StoredAlert[], id: string) =>
  open.find((alert) => alert.id === id)?.key ?? 'unknown';
