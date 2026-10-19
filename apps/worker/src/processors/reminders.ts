import { UnrecoverableError } from 'bullmq';
import type { Job } from 'bullmq';

import type { ReminderScheduler, ReminderStore, SendEmail } from '@scheduler/email-engine';
import type { SendFollowUpPayload, SendReminderPayload } from '@scheduler/jobs';

import type { Clock } from '../lib/clock';
import { viewForAttendee, viewForHost } from '../mail/booking-email';
import { followUpEmailInput } from '../mail/follow-up-email';
import { reminderEmailInput } from '../mail/reminder-email';
import type { ReminderEmailSettings } from '../mail/reminder-email';
import type { JobProcessor, WorkerContext } from '../worker-factory';

import type { BookingEffectsRepository, EffectsView } from './booking-effects/repository';
import { isPermanentEmailError } from './email';

export interface RemindersProcessorDeps {
  repository: Pick<BookingEffectsRepository, 'load' | 'createFeedbackToken'>;
  sendEmail: SendEmail;
  store: Pick<ReminderStore, 'markStatus'>;
  scheduler: Pick<ReminderScheduler, 'recover'>;
  clock: Clock;
  settings: ReminderEmailSettings;
}

/** Phase 10 D3: the built-in feedback link works for 30 days after the follow-up is sent. */
export const FEEDBACK_TOKEN_TTL_MS = 30 * 24 * 60 * 60_000;

/**
 * Who an invitee-side email goes to: the invitee, or (Phase 12) each attendee holding a seat in a
 * group session, as their own email (the job id plus their id keeps each deduped apart).
 */
function inviteeCopies(view: EffectsView, jobId: string): { view: EffectsView; key: string }[] {
  if (view.seatLimit === null) return [{ view, key: jobId }];
  return view.attendees.map((attendee) => ({
    view: viewForAttendee(view, attendee.id, { ownStatus: true }),
    key: `${jobId}_${attendee.id}`,
  }));
}

/** The organizer, then (Phase 13 M2) each co-host of a collective booking, as their own email. */
function hostCopies(view: EffectsView, jobId: string): { view: EffectsView; key: string }[] {
  return [
    { view, key: jobId },
    ...view.coHosts.map((host) => ({
      view: viewForHost(view, host.userId),
      key: `${jobId}_h${host.userId}`,
    })),
  ];
}

/**
 * `reminders` queue (Phase 7 M7). `send-reminder` revalidates the booking first: a job for a
 * moved or cancelled booking is stale (CANCELLED), one that runs after the start is MISSED.
 * `recover` restores reminders Redis lost.
 */
export function createRemindersProcessor(deps: RemindersProcessorDeps): JobProcessor {
  async function sendReminder(job: Job, context: WorkerContext) {
    const payload = job.data as SendReminderPayload;
    const jobId = job.id ?? '';
    const now = deps.clock.now();
    const view = await deps.repository.load(payload.bookingId);
    if (view?.status !== 'CONFIRMED' || view.start !== payload.startUtcMs) {
      await deps.store.markStatus([jobId], 'CANCELLED', now);
      return { status: 'stale' };
    }
    if (now >= view.start) {
      await deps.store.markStatus([jobId], 'MISSED', now);
      return { status: 'missed' };
    }
    const copies =
      payload.audience === 'owner' ? hostCopies(view, jobId) : inviteeCopies(view, jobId);
    const inputs = copies.flatMap((copy) => {
      const input = reminderEmailInput(
        copy.view,
        { audience: payload.audience, offsetMin: payload.offsetMin, jobId: copy.key },
        deps.settings,
      );
      return input === null ? [] : [input];
    });
    if (inputs.length === 0) {
      await deps.store.markStatus([jobId], 'CANCELLED', now);
      return { status: 'no-recipient' };
    }
    try {
      const results = [];
      for (const input of inputs) results.push(await deps.sendEmail(input));
      await deps.store.markStatus([jobId], 'DONE', now);
      context.logger.info(
        { bookingId: view.id, audience: payload.audience, sent: results.length },
        'Reminder queued',
      );
      return results.length === 1 ? results[0] : { sent: results.length };
    } catch (error) {
      if (isPermanentEmailError(error)) throw new UnrecoverableError((error as Error).message);
      throw error;
    }
  }

  /** Built-in: a fresh single-purpose token; external: the event's https form. */
  async function feedbackUrlOf(view: EffectsView, now: number): Promise<string | null> {
    if (view.feedback.mode === 'EXTERNAL') return view.feedback.url;
    const token = await deps.repository.createFeedbackToken(view.id, now + FEEDBACK_TOKEN_TTL_MS);
    return `${deps.settings.webUrl}/f/${token}`;
  }

  /**
   * Phase 10 M3. Revalidated like a reminder (cancelled or moved → stale), and skipped when the
   * owner marked every attendee as a no-show.
   */
  async function sendFollowUp(job: Job, context: WorkerContext) {
    const payload = job.data as SendFollowUpPayload;
    const jobId = job.id ?? '';
    const now = deps.clock.now();
    const view = await deps.repository.load(payload.bookingId);
    if (view?.status !== 'CONFIRMED' || view.end !== payload.endUtcMs) {
      await deps.store.markStatus([jobId], 'CANCELLED', now);
      return { status: 'stale' };
    }
    if (view.attendees.length > 0 && view.attendees.every((attendee) => attendee.noShow)) {
      await deps.store.markStatus([jobId], 'CANCELLED', now);
      return { status: 'no-show' };
    }
    const feedbackUrl = await feedbackUrlOf(view, now);
    const inputs = inviteeCopies(view, jobId)
      // Phase 12: no follow-up to a group attendee the owner marked as a no-show.
      .filter((copy) => view.seatLimit === null || !copy.view.attendees.every((a) => a.noShow))
      .flatMap((copy) => {
        const input = followUpEmailInput(
          copy.view,
          { jobId: copy.key, feedbackUrl },
          deps.settings,
        );
        return input === null ? [] : [input];
      });
    if (inputs.length === 0) {
      await deps.store.markStatus([jobId], 'CANCELLED', now);
      return { status: 'no-recipient' };
    }
    try {
      const results = [];
      for (const input of inputs) results.push(await deps.sendEmail(input));
      await deps.store.markStatus([jobId], 'DONE', now);
      context.logger.info({ bookingId: view.id, sent: results.length }, 'Follow-up queued');
      return results.length === 1 ? results[0] : { sent: results.length };
    } catch (error) {
      if (isPermanentEmailError(error)) throw new UnrecoverableError((error as Error).message);
      throw error;
    }
  }

  return async (job: Job, context: WorkerContext) => {
    if (job.name === 'send-reminder') return sendReminder(job, context);
    if (job.name === 'send-follow-up') return sendFollowUp(job, context);
    if (job.name === 'recover') return deps.scheduler.recover();
    context.logger.warn({ jobName: job.name }, 'Unknown reminders job name received');
    return { status: 'unknown_job' };
  };
}
