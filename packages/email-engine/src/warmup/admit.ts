import type { EmailCategory } from '../types';

import { deferUntil } from './schedule';

/** Reminders, follow-ups and digests may use this much of a cap: 20 % stays for booking mail. */
export const NON_TRANSACTIONAL_SHARE = 0.8;

/** Never deferred: sign-in mail, delivery alerts and test sends. */
const EXEMPT = new Set<EmailCategory>(['ACCOUNT', 'ALERT', 'TEST']);

export type WarmupDecision =
  { admit: true } | { admit: false; reason: 'warmup_cap' | 'warmup_reserve'; until: number };

/**
 * Phase 10 M10: send now or wait for tomorrow. `sentToday` counts the sends already admitted today
 * for this domain and provider group (not this one).
 */
export function admitWarmup({
  category,
  cap,
  sentToday,
  now,
}: {
  category: EmailCategory;
  cap: number | null;
  sentToday: number;
  now: number;
}): WarmupDecision {
  if (cap === null || EXEMPT.has(category)) return { admit: true };
  if (category === 'TRANSACTIONAL') {
    return sentToday < cap
      ? { admit: true }
      : { admit: false, reason: 'warmup_cap', until: deferUntil(now) };
  }
  return sentToday < Math.floor(cap * NON_TRANSACTIONAL_SHARE)
    ? { admit: true }
    : { admit: false, reason: 'warmup_reserve', until: deferUntil(now) };
}

/** A reminder for a meeting that has already started: skipped rather than sent late. */
export const isStaleReminder = ({
  templateKey,
  bookingStartAt,
  now,
}: {
  templateKey: string;
  bookingStartAt: number | null;
  now: number;
}): boolean =>
  templateKey === 'booking.reminder' && bookingStartAt !== null && now >= bookingStartAt;
