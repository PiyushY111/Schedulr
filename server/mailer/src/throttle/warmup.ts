/** Daily sends while a new IP/domain builds reputation (day 0 = warmupStartedAt), then uncapped. */
export const WARMUP_DAILY_CAPS = [50, 100, 200, 400, 800, 1600, 3200] as const;

const DAY_MS = 86_400_000;

/** Today's cap, or null when warm-up is over or never started. */
export function warmupCap(warmupStartedAt: number | null, now: number): number | null {
  if (warmupStartedAt === null) return null;
  const day = Math.floor((now - warmupStartedAt) / DAY_MS);
  if (day < 0) return WARMUP_DAILY_CAPS[0];
  return WARMUP_DAILY_CAPS[day] ?? null;
}

/** `YYYY-MM-DD` (UTC) for the daily counter key. */
export const utcDay = (now: number): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC' }).format(now);

/** Start of the next UTC day: where a capped message is deferred to. */
export const nextUtcDay = (now: number): number => (Math.floor(now / DAY_MS) + 1) * DAY_MS;
