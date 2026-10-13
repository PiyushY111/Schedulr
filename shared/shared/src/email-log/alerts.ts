import { z } from 'zod';

const isoDate = z.iso.date();
const DAY_MS = 86_400_000;

/** `YYYY-MM-DD` → whole days since the epoch (UTC; dates carry no zone). */
const dayNumber = (date: string) => {
  const [year = 0, month = 1, day = 1] = date.split('-').map(Number);
  return Date.UTC(year, month - 1, day) / DAY_MS;
};
/** The overview asks for a few weeks at most. */
const MAX_STATS_DAYS = 92;

/** `GET /email/stats`: UTC dates (the stats are kept per UTC day), both included. */
export const emailStatsQuerySchema = z
  .strictObject({
    from: isoDate,
    to: isoDate,
    groupBy: z.enum(['day', 'provider', 'category']).default('day'),
  })
  .refine((query) => query.from <= query.to, {
    message: 'The end must not be before the start',
    path: ['to'],
  })
  .refine((query) => dayNumber(query.to) - dayNumber(query.from) < MAX_STATS_DAYS, {
    message: `Ask for at most ${String(MAX_STATS_DAYS)} days`,
    path: ['from'],
  });
export type EmailStatsQuery = z.output<typeof emailStatsQuerySchema>;

export const alertsQuerySchema = z.strictObject({
  state: z.enum(['open', 'resolved']).default('open'),
});

/** One row of `GET /email/stats` (`key`: the day, provider group or category). */
export interface EmailStatsRow {
  key: string;
  queued: number;
  sent: number;
  delivered: number;
  deferred: number;
  bounced: number;
  complained: number;
  opened: number;
  clicked: number;
}

export interface EmailAlertView {
  id: string;
  key: string;
  severity: 'WARNING' | 'CRITICAL';
  title: string;
  summary: string;
  /** Anchor in docs/runbooks/alerts.md, or null. */
  runbook: string | null;
  openedAt: string;
  resolvedAt: string | null;
}

const num = (value: unknown) => (typeof value === 'number' ? value : 0);
const percent = (rate: unknown) => `${String(Math.round(num(rate) * 1000) / 10)}%`;
const emails = (count: number) => (count === 1 ? '1 email' : `${String(count)} emails`);

function duration(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${String(rest)} min`;
  return rest === 0 ? `${String(hours)} h` : `${String(hours)} h ${String(rest)} min`;
}

/**
 * Phase 10 M7: an alert in the owner's words (title, one-line summary with the numbers, runbook
 * anchor). Used by the alert email, the push and the overview page.
 */
export function describeAlert(
  key: string,
  detail: Readonly<Record<string, unknown>>,
): { title: string; summary: string; runbook: string | null } {
  if (key === 'bounce_rate') {
    return {
      title: 'Bounce rate is high',
      summary: `${String(num(detail.hardBounces))} of ${emails(num(detail.sent))} (${percent(detail.rate)}) hard-bounced in the last 24 hours.`,
      runbook: 'bounce-rate',
    };
  }
  if (key === 'complaint_rate') {
    return {
      title: 'Spam complaints are high',
      summary: `${String(num(detail.complaints))} spam complaints for ${emails(num(detail.delivered))} delivered (${percent(detail.rate)}) in the last 7 days.`,
      runbook: 'complaint-rate',
    };
  }
  if (key === 'deferred_backlog') {
    return {
      title: 'Emails are waiting to be delivered',
      summary: `${emails(num(detail.deferred))} are being retried; the oldest has waited ${duration(num(detail.oldestAgeMinutes))}.`,
      runbook: 'deferred-backlog',
    };
  }
  if (key.startsWith('blocklist:')) {
    const zone = key.slice('blocklist:'.length);
    return {
      title: `Sending IP is listed on ${zone}`,
      summary: 'Some providers may reject or junk your email until the listing is removed.',
      runbook: 'blocklist',
    };
  }
  if (key === 'dkim_failure') {
    return {
      title: 'DKIM signatures are failing',
      summary:
        detail.selfCheck === 'mismatch'
          ? 'The DKIM key published in DNS does not match the one used to sign.'
          : `${percent(detail.rate)} of reported messages failed DKIM in the last 3 days.`,
      runbook: 'dkim-failure',
    };
  }
  if (key === 'dns_misconfigured') {
    return {
      title: 'A DNS record for email is wrong',
      summary: 'One or more required records (SPF, DKIM, DMARC, MX, PTR) failed the last check.',
      runbook: 'dns-misconfigured',
    };
  }
  return {
    title: 'Email delivery needs attention',
    summary: 'Open the email overview for details.',
    runbook: null,
  };
}
