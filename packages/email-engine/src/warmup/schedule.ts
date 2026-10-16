import type { WarmupSchedule } from '@scheduler/shared';

const DAY_MS = 86_400_000;
/** Deferred mail goes out a few minutes after midnight UTC, once the day's counters reset. */
const DEFER_OFFSET_MS = 5 * 60_000;

const utcDayIndex = (ms: number) => Math.floor(ms / DAY_MS);

/** Day N of warm-up (1 = the UTC day it started); null when it never started. */
export function warmupDay(startedAt: number | null, now: number): number | null {
  if (startedAt === null) return null;
  return Math.max(1, utcDayIndex(now) - utcDayIndex(startedAt) + 1);
}

/** The cap per provider group on day N; null = no cap (warm-up over). */
export function capForDay(schedule: WarmupSchedule, day: number): number | null {
  if (day >= schedule.unlimitedFromDay) return null;
  let cap = schedule.steps[0]?.cap ?? null;
  for (const step of schedule.steps) if (step.day <= day) cap = step.cap;
  return cap;
}

/** 00:05 UTC on the next day. */
export const deferUntil = (now: number): number =>
  (utcDayIndex(now) + 1) * DAY_MS + DEFER_OFFSET_MS;

/** `YYYY-MM-DD` (UTC): the day of a counter. */
export const warmupCounterDay = (now: number): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC' }).format(now);

/** Redis key of today's admitted sends for one domain and provider group (mailer and API). */
export const warmupCounterKey = (domain: string, group: string, now: number): string =>
  `warmup:${domain.toLowerCase()}:${group}:${warmupCounterDay(now)}`;
