import type { AlertFinding, AlertSeverity } from './rules';

/** An alert that is open (not resolved), as the planner needs it. */
export interface OpenAlert {
  id: string;
  key: string;
  severity: AlertSeverity;
  /** Evaluations in a row without the condition (kept in the alert's detail). */
  cleanRuns: number;
  notifiedAt: number | null;
}

/** A key's last notification (open or resolved alerts), for the cooldown. */
export type LastNotified = Readonly<Record<string, { at: number; severity: AlertSeverity }>>;

export interface AlertPlan {
  open: (AlertFinding & { notify: boolean })[];
  /** Still open: new severity/detail, or one more clean evaluation. */
  update: {
    id: string;
    severity: AlertSeverity;
    detail?: Record<string, unknown>;
    cleanRuns: number;
    notify: boolean;
  }[];
  resolve: string[];
}

/** Notify a key at most this often (a new or worse problem always gets through). */
export const ALERT_COOLDOWN_MS = 6 * 3_600_000;
/** Clean evaluations in a row before an alert resolves (no flapping). */
export const CLEAN_RUNS_TO_RESOLVE = 2;

const RANK: Record<AlertSeverity, number> = { WARNING: 1, CRITICAL: 2 };

function cooledDown(last: LastNotified[string] | undefined, severity: AlertSeverity, now: number) {
  if (last === undefined) return true;
  if (RANK[severity] > RANK[last.severity]) return true;
  return now - last.at >= ALERT_COOLDOWN_MS;
}

/**
 * Phase 10 M7 alert state machine: what to open, update and resolve after one evaluation.
 * One open alert per key; notify on open and on escalation only, at most every 6 h per key.
 */
export function planAlerts({
  open,
  findings,
  lastNotified,
  now,
}: {
  open: readonly OpenAlert[];
  findings: readonly AlertFinding[];
  lastNotified: LastNotified;
  now: number;
}): AlertPlan {
  const plan: AlertPlan = { open: [], update: [], resolve: [] };
  const openByKey = new Map(open.map((alert) => [alert.key, alert]));
  const found = new Set(findings.map((f) => f.key));

  for (const finding of findings) {
    const current = openByKey.get(finding.key);
    if (current === undefined) {
      plan.open.push({
        ...finding,
        notify: cooledDown(lastNotified[finding.key], finding.severity, now),
      });
      continue;
    }
    plan.update.push({
      id: current.id,
      severity: finding.severity,
      detail: finding.detail,
      cleanRuns: 0,
      notify: RANK[finding.severity] > RANK[current.severity],
    });
  }

  for (const alert of open) {
    if (found.has(alert.key)) continue;
    const cleanRuns = alert.cleanRuns + 1;
    if (cleanRuns >= CLEAN_RUNS_TO_RESOLVE) plan.resolve.push(alert.id);
    else plan.update.push({ id: alert.id, severity: alert.severity, cleanRuns, notify: false });
  }
  return plan;
}
