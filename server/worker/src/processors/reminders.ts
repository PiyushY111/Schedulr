import { UnrecoverableError } from 'bullmq';
import type { Job } from 'bullmq';

import type { ReminderScheduler, ReminderStore, SendEmail } from '@scheduler/email-engine';
import type { SendReminderPayload } from '@scheduler/jobs';

import type { Clock } from '../lib/clock';
import { reminderEmailInput } from '../mail/reminder-email';
import type { ReminderEmailSettings } from '../mail/reminder-email';
import type { JobProcessor, WorkerContext } from '../worker-factory';

import type { BookingEffectsRepository } from './booking-effects/repository';
import { isPermanentEmailError } from './email';

export interface RemindersProcessorDeps {
  repository: Pick<BookingEffectsRepository, 'load'>;
  sendEmail: SendEmail;
  store: Pick<ReminderStore, 'markStatus'>;
  scheduler: Pick<ReminderScheduler, 'recover'>;
  clock: Clock;
  settings: ReminderEmailSettings;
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
    const input = reminderEmailInput(
      view,
      { audience: payload.audience, offsetMin: payload.offsetMin, jobId },
      deps.settings,
    );
    if (input === null) {
      await deps.store.markStatus([jobId], 'CANCELLED', now);
      return { status: 'no-recipient' };
    }
    try {
      const result = await deps.sendEmail(input);
      await deps.store.markStatus([jobId], 'DONE', now);
      context.logger.info(
        { bookingId: view.id, audience: payload.audience, ...result },
        'Reminder queued',
      );
      return result;
    } catch (error) {
      if (isPermanentEmailError(error)) throw new UnrecoverableError((error as Error).message);
      throw error;
    }
  }

  return async (job: Job, context: WorkerContext) => {
    if (job.name === 'send-reminder') return sendReminder(job, context);
    if (job.name === 'recover') return deps.scheduler.recover();
    context.logger.warn({ jobName: job.name }, 'Unknown reminders job name received');
    return { status: 'unknown_job' };
  };
}
