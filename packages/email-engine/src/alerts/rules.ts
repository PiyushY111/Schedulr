/** Severities as stored (`AlertSeverity`). */
export type AlertSeverity = 'WARNING' | 'CRITICAL';

/** What the rules look at, gathered by the worker after each stats rollup. */
export interface AlertSignals {
  /** Messages accepted by receiving servers over the rolling last 24 h. */
  sent24h: number;
  hardBounces24h: number;
  /** Over the last 7 days. */
  delivered7d: number;
  complaints7d: number;
  deferredCount: number;
  /** Null when nothing is deferred. */
  oldestDeferredAgeMs: number | null;
  /** M9: the latest blocklist checks of the sending IP(s). */
  blocklists: readonly { zone: string; listed: boolean }[];
  /** M10: DKIM results for our IPs in DMARC aggregate reports over the last 3 days. */
  dmarcDkim: { total: number; failed: number };
  /** M9: the published DKIM key matches ours (null: not checked). */
  dkimSelfCheckOk: boolean | null;
  /** M9: required DNS records failing, per sending domain. */
  dnsFailing: readonly { domain: string; records: readonly string[] }[];
}

/** Nothing measured yet: no rule fires. */
export const NO_SIGNALS: AlertSignals = {
  sent24h: 0,
  hardBounces24h: 0,
  delivered7d: 0,
  complaints7d: 0,
  deferredCount: 0,
  oldestDeferredAgeMs: null,
  blocklists: [],
  dmarcDkim: { total: 0, failed: 0 },
  dkimSelfCheckOk: null,
  dnsFailing: [],
};

export interface AlertFinding {
  /** `bounce_rate`, `blocklist:<zone>`, … (one open alert per key). */
  key: string;
  severity: AlertSeverity;
  detail: Record<string, unknown>;
}

const HOUR_MS = 3_600_000;

/** Thresholds (Phase 10 M7 table); below the minimum volume a rate says nothing. */
export const ALERT_THRESHOLDS = {
  bounceRate: 0.05,
  bounceMinSent: 20,
  complaintRate: 0.001,
  complaintMinDelivered: 100,
  deferredCount: 50,
  deferredAgeWarningMs: 2 * HOUR_MS,
  deferredAgeCriticalMs: 12 * HOUR_MS,
  dkimFailRate: 0.02,
} as const;

const T = ALERT_THRESHOLDS;
const ratio = (part: number, whole: number) => Math.round((part / whole) * 10_000) / 10_000;

function bounceRate(s: AlertSignals): AlertFinding | null {
  if (s.sent24h < T.bounceMinSent || s.hardBounces24h / s.sent24h <= T.bounceRate) return null;
  return {
    key: 'bounce_rate',
    severity: 'CRITICAL',
    detail: {
      sent: s.sent24h,
      hardBounces: s.hardBounces24h,
      rate: ratio(s.hardBounces24h, s.sent24h),
      threshold: T.bounceRate,
    },
  };
}

function complaintRate(s: AlertSignals): AlertFinding | null {
  if (
    s.delivered7d < T.complaintMinDelivered ||
    s.complaints7d / s.delivered7d <= T.complaintRate
  ) {
    return null;
  }
  return {
    key: 'complaint_rate',
    severity: 'CRITICAL',
    detail: {
      delivered: s.delivered7d,
      complaints: s.complaints7d,
      rate: ratio(s.complaints7d, s.delivered7d),
      threshold: T.complaintRate,
    },
  };
}

function deferredBacklog(s: AlertSignals): AlertFinding | null {
  const age = s.oldestDeferredAgeMs ?? 0;
  if (s.deferredCount <= T.deferredCount && age <= T.deferredAgeWarningMs) return null;
  return {
    key: 'deferred_backlog',
    severity: age > T.deferredAgeCriticalMs ? 'CRITICAL' : 'WARNING',
    detail: { deferred: s.deferredCount, oldestAgeMinutes: Math.round(age / 60_000) },
  };
}

const blocklists = (s: AlertSignals): AlertFinding[] =>
  s.blocklists
    .filter((check) => check.listed)
    .map((check) => ({
      key: `blocklist:${check.zone}`,
      severity: 'CRITICAL',
      detail: { zone: check.zone },
    }));

function dkimFailure(s: AlertSignals): AlertFinding | null {
  const { total, failed } = s.dmarcDkim;
  const reportsFail = total > 0 && failed / total > T.dkimFailRate;
  if (!reportsFail && s.dkimSelfCheckOk !== false) return null;
  return {
    key: 'dkim_failure',
    severity: 'CRITICAL',
    detail: {
      ...(reportsFail ? { reported: total, failed, rate: ratio(failed, total) } : {}),
      ...(s.dkimSelfCheckOk === false ? { selfCheck: 'mismatch' } : {}),
    },
  };
}

function dnsMisconfigured(s: AlertSignals): AlertFinding | null {
  if (s.dnsFailing.length === 0) return null;
  return { key: 'dns_misconfigured', severity: 'WARNING', detail: { domains: s.dnsFailing } };
}

/** Every rule against the signals: one finding per key whose condition holds. */
export function evaluateAlertRules(signals: AlertSignals): AlertFinding[] {
  return [
    bounceRate(signals),
    complaintRate(signals),
    deferredBacklog(signals),
    ...blocklists(signals),
    dkimFailure(signals),
    dnsMisconfigured(signals),
  ].filter((finding): finding is AlertFinding => finding !== null);
}
