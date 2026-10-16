import type { EpochMs } from '@scheduler/scheduling/time';

import type { EngineLogger } from '../ports';

import { parseFollowUpJobId, planFollowUp } from './plan-follow-up';
import type { FollowUpPlan } from './plan-follow-up';
import { planReminders } from './plan-reminders';
import type { ReminderAudience, ReminderBooking, ReminderPlan } from './plan-reminders';
import { parseReminderJobId } from './reminder-job-id';

export interface ScheduledReminder {
  id: string;
  jobId: string;
  bookingId: string;
  runAt: EpochMs;
}

export interface NewScheduledReminder {
  bookingId: string;
  jobId: string;
  audience: ReminderAudience;
  offsetMinutes: number;
  runAt: EpochMs;
  /** Phase 10 M3: a FOLLOW_UP row (`audience` is then always `invitee`). */
  followUp?: true | undefined;
}

/** The `ScheduledJob` mirror (Prisma implementation: store/prisma-reminder-store.ts). */
export interface ReminderStore {
  loadBooking(bookingId: string): Promise<ReminderBooking | null>;
  /** Inserts missing rows as SCHEDULED; existing rows (any status) are left alone. */
  insertScheduled(rows: readonly NewScheduledReminder[]): Promise<void>;
  /** SCHEDULED → `status` for these job ids (other statuses are final). */
  markStatus(
    jobIds: readonly string[],
    status: 'DONE' | 'CANCELLED' | 'MISSED',
    at: EpochMs,
  ): Promise<number>;
  scheduledForBooking(bookingId: string): Promise<ScheduledReminder[]>;
  /** SCHEDULED rows in id order, after `afterId`. */
  scheduledPage(afterId: string | null, limit: number): Promise<ScheduledReminder[]>;
  /** Active bookings starting after `now`, in id order, after `afterId`. */
  upcomingBookings(now: EpochMs, afterId: string | null, limit: number): Promise<ReminderBooking[]>;
}

export interface ReminderJobData {
  bookingId: string;
  audience: ReminderAudience;
  offsetMin: number;
  startUtcMs: number;
}

export interface FollowUpJobData {
  bookingId: string;
  endUtcMs: number;
}

export interface ReminderQueue {
  /** No-op when a job with this id exists. */
  add(jobId: string, data: ReminderJobData, delayMs: number): Promise<void>;
  /** Phase 10 M3: a `send-follow-up` job, same terms. */
  addFollowUp(jobId: string, data: FollowUpJobData, delayMs: number): Promise<void>;
  /** Ignores a missing job. */
  remove(jobId: string): Promise<void>;
  exists(jobId: string): Promise<boolean>;
}

/** Reminders missed by less than this (downtime) are still sent; older ones are MISSED. */
export const RECOVER_GRACE_MS = 30 * 60_000;
export const RECOVER_BATCH = 500;

export interface RecoverResult {
  restored: number;
  missed: number;
  created: number;
}

const toRow =
  (bookingId: string) =>
  (plan: ReminderPlan): NewScheduledReminder => ({
    bookingId,
    jobId: plan.jobId,
    audience: plan.audience,
    offsetMinutes: plan.offsetMin,
    runAt: plan.runAt,
  });

const followUpRow = (booking: ReminderBooking, plan: FollowUpPlan): NewScheduledReminder => ({
  bookingId: booking.bookingId,
  jobId: plan.jobId,
  audience: 'invitee',
  offsetMinutes: booking.followUp?.offsetMin ?? 0,
  runAt: plan.runAt,
  followUp: true,
});

const dataOf = (booking: ReminderBooking, plan: ReminderPlan): ReminderJobData => ({
  bookingId: booking.bookingId,
  audience: plan.audience,
  offsetMin: plan.offsetMin,
  startUtcMs: booking.startUtc,
});

/**
 * Reminder jobs in Redis, mirrored in `ScheduledJob` (Postgres is the truth). The row is written
 * first: if Redis is down or loses data, `recover()` puts the job back.
 */
export function createReminderScheduler(deps: {
  store: ReminderStore;
  queue: ReminderQueue;
  clock: { now(): EpochMs };
  logger: EngineLogger;
}) {
  const { store, queue, clock, logger } = deps;

  async function enqueue(booking: ReminderBooking, plans: readonly ReminderPlan[], now: EpochMs) {
    let failures = 0;
    for (const plan of plans) {
      try {
        await queue.add(plan.jobId, dataOf(booking, plan), Math.max(0, plan.runAt - now));
      } catch (error) {
        failures += 1;
        logger.error(
          { err: error, jobId: plan.jobId },
          'Could not queue a reminder; recovery will retry',
        );
      }
    }
    return failures;
  }

  async function enqueueFollowUp(booking: ReminderBooking, plan: FollowUpPlan, now: EpochMs) {
    if (booking.endUtc === undefined) return 0;
    try {
      const data = { bookingId: booking.bookingId, endUtcMs: booking.endUtc };
      await queue.addFollowUp(plan.jobId, data, Math.max(0, plan.runAt - now));
      return 0;
    } catch (error) {
      logger.error(
        { err: error, jobId: plan.jobId },
        'Could not queue a follow-up; recovery will retry',
      );
      return 1;
    }
  }

  async function scheduleBooking(booking: ReminderBooking): Promise<number> {
    const now = clock.now();
    const plans = planReminders(booking, now);
    const followUp = planFollowUp(booking, now);
    const rows = [
      ...plans.map(toRow(booking.bookingId)),
      ...(followUp === null ? [] : [followUpRow(booking, followUp)]),
    ];
    if (rows.length === 0) return 0;
    await store.insertScheduled(rows);
    await enqueue(booking, plans, now);
    if (followUp !== null) await enqueueFollowUp(booking, followUp, now);
    return rows.length;
  }

  async function schedule(bookingId: string): Promise<number> {
    const booking = await store.loadBooking(bookingId);
    return booking === null ? 0 : scheduleBooking(booking);
  }

  async function cancel(bookingId: string): Promise<number> {
    const rows = await store.scheduledForBooking(bookingId);
    for (const row of rows) await queue.remove(row.jobId);
    return store.markStatus(
      rows.map((row) => row.jobId),
      'CANCELLED',
      clock.now(),
    );
  }

  /** The old row's reminders go; the new row gets fresh ones (new ids: the start changed). */
  async function reschedule(previousBookingId: string, bookingId: string): Promise<number> {
    await cancel(previousBookingId);
    return schedule(bookingId);
  }

  /** 1 when re-queued; a follow-up whose meeting moved or was cancelled is stale. */
  async function restoreFollowUp(row: ScheduledReminder, endUtc: EpochMs, now: EpochMs) {
    const booking = await store.loadBooking(row.bookingId);
    if (booking?.status !== 'CONFIRMED' || booking.endUtc !== endUtc) {
      await store.markStatus([row.jobId], 'CANCELLED', now);
      return 0;
    }
    const data = { bookingId: row.bookingId, endUtcMs: endUtc };
    await queue.addFollowUp(row.jobId, data, Math.max(0, row.runAt - now));
    return 1;
  }

  async function restoreRows(now: EpochMs): Promise<Pick<RecoverResult, 'restored' | 'missed'>> {
    let restored = 0;
    let missed = 0;
    let after: string | null = null;
    for (;;) {
      const page = await store.scheduledPage(after, RECOVER_BATCH);
      const stale = page
        .filter((row) => row.runAt <= now - RECOVER_GRACE_MS)
        .map((row) => row.jobId);
      missed += await store.markStatus(stale, 'MISSED', now);
      for (const row of page.filter((candidate) => candidate.runAt > now - RECOVER_GRACE_MS)) {
        if (await queue.exists(row.jobId)) continue;
        const followUp = parseFollowUpJobId(row.jobId);
        if (followUp !== null) {
          restored += await restoreFollowUp(row, followUp.endUtc, now);
          continue;
        }
        const key = parseReminderJobId(row.jobId);
        const booking = await store.loadBooking(row.bookingId);
        if (key === null || booking?.status !== 'CONFIRMED' || booking.startUtc !== key.startUtc) {
          // The booking moved or was cancelled since: this row is stale.
          await store.markStatus([row.jobId], 'CANCELLED', now);
          continue;
        }
        const data = {
          bookingId: key.bookingId,
          audience: key.audience,
          offsetMin: key.offsetMin,
          startUtcMs: key.startUtc,
        };
        await queue.add(row.jobId, data, Math.max(0, row.runAt - now));
        restored += 1;
      }
      if (page.length < RECOVER_BATCH) return { restored, missed };
      after = page.at(-1)?.id ?? null;
    }
  }

  async function createMissingRows(now: EpochMs): Promise<number> {
    let created = 0;
    let after: string | null = null;
    for (;;) {
      const bookings = await store.upcomingBookings(now, after, RECOVER_BATCH);
      for (const booking of bookings) {
        const known = new Set(
          (await store.scheduledForBooking(booking.bookingId)).map((row) => row.jobId),
        );
        const plans = planReminders(booking, now);
        const missing = plans.filter((plan) => !known.has(plan.jobId));
        const followUp = planFollowUp(booking, now);
        const missingFollowUp = followUp !== null && !known.has(followUp.jobId) ? followUp : null;
        if (missing.length === 0 && missingFollowUp === null) continue;
        // Rows of any status block re-creation (insertScheduled skips them), so DONE/CANCELLED stay.
        await store.insertScheduled([
          ...missing.map(toRow(booking.bookingId)),
          ...(missingFollowUp === null ? [] : [followUpRow(booking, missingFollowUp)]),
        ]);
        const failures = await enqueue(booking, missing, now);
        created += missing.length - failures;
        if (missingFollowUp !== null) {
          created += 1 - (await enqueueFollowUp(booking, missingFollowUp, now));
        }
      }
      if (bookings.length < RECOVER_BATCH) return created;
      after = bookings.at(-1)?.bookingId ?? null;
    }
  }

  /**
   * `reminders/recover` (on boot and every 15 min): rows whose job is missing are re-queued
   * (reminders missed during up to 30 min of downtime are sent now, older ones MISSED), then
   * upcoming bookings without rows get them (a handler crashed before scheduling).
   */
  async function recover(): Promise<RecoverResult> {
    const now = clock.now();
    const rows = await restoreRows(now);
    const created = await createMissingRows(now);
    const result = { ...rows, created };
    logger.info(result, 'Reminder recovery finished');
    return result;
  }

  return { schedule, scheduleBooking, cancel, reschedule, recover };
}

export type ReminderScheduler = ReturnType<typeof createReminderScheduler>;
