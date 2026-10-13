import type { EmailStatsRow } from '@scheduler/shared';

const DAY_MS = 86_400_000;
const utcDate = (ms: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC' }).format(ms);

/** The last `count` UTC dates ending today (stats are kept per UTC day). */
export function lastUtcDays(nowMs: number, count: number): string[] {
  return Array.from({ length: count }, (_, index) => utcDate(nowMs - (count - 1 - index) * DAY_MS));
}

export const EMPTY_ROW = {
  queued: 0,
  sent: 0,
  delivered: 0,
  deferred: 0,
  bounced: 0,
  complained: 0,
  opened: 0,
  clicked: 0,
} as const;

/** One row per day, zeros for days without mail. */
export const fillDays = (
  days: readonly string[],
  rows: readonly EmailStatsRow[],
): EmailStatsRow[] =>
  days.map((key) => rows.find((row) => row.key === key) ?? { key, ...EMPTY_ROW });

export function totalsOf(rows: readonly EmailStatsRow[]) {
  return rows.reduce(
    (sum, row) => ({
      sent: sum.sent + row.sent,
      delivered: sum.delivered + row.delivered,
      deferred: sum.deferred + row.deferred,
      bounced: sum.bounced + row.bounced,
      complained: sum.complained + row.complained,
    }),
    { sent: 0, delivered: 0, deferred: 0, bounced: 0, complained: 0 },
  );
}

/** `95.0%`; tiny rates (complaints) keep two decimals; `—` without a base. */
export function rate(part: number, whole: number, decimals = 1): string {
  if (whole === 0) return '—';
  return `${((part / whole) * 100).toFixed(decimals)}%`;
}

/** `12 Oct` for a UTC date. */
export const dayLabel = (date: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short' }).format(
    Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10))),
  );

export const PROVIDER_LABELS: Record<string, string> = {
  gmail: 'Gmail',
  outlook: 'Outlook',
  yahoo: 'Yahoo & AOL',
  apple: 'iCloud',
  other: 'Other',
};
