import type { EmailCategory } from '@scheduler/email-engine';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

/** Delay before retry n (1-based) after a temporary failure; 8 h from the 7th on. */
export const RETRY_DELAYS_MS = [
  5 * MINUTE_MS,
  15 * MINUTE_MS,
  30 * MINUTE_MS,
  HOUR_MS,
  2 * HOUR_MS,
  4 * HOUR_MS,
  8 * HOUR_MS,
] as const;

/** RFC 5321 §4.5.4.1 suggests 4–5 days; 72 h keeps booking mail relevant. */
export const RETRY_WINDOW_MS = 72 * HOUR_MS;
/** Reset/verify links expire in about an hour: retrying for days is pointless. */
export const ACCOUNT_RETRY_WINDOW_MS = 2 * HOUR_MS;
export const JITTER = 0.1;

export type RetryDecision = { retryAt: number } | { expired: true };

export function retryDelay(failures: number, random: () => number = Math.random): number {
  const base = RETRY_DELAYS_MS[Math.min(Math.max(failures, 1), RETRY_DELAYS_MS.length) - 1] ?? 0;
  return Math.round(base * (1 + JITTER * (2 * random() - 1)));
}

/**
 * When to retry after the `failures`-th temporary failure, or `expired` once the next try would
 * fall outside the window that started at the first attempt.
 */
export function nextRetry(input: {
  failures: number;
  firstAttemptAt: number;
  now: number;
  category: EmailCategory;
  random?: () => number;
}): RetryDecision {
  const window = input.category === 'ACCOUNT' ? ACCOUNT_RETRY_WINDOW_MS : RETRY_WINDOW_MS;
  const retryAt = input.now + retryDelay(input.failures, input.random);
  return retryAt > input.firstAttemptAt + window ? { expired: true } : { retryAt };
}
