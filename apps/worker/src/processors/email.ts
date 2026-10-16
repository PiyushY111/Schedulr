import { UnrecoverableError } from 'bullmq';
import type { Job } from 'bullmq';

import {
  CategoryMismatchError,
  InvalidRecipientError,
  TemplateDataError,
} from '@scheduler/email-engine';
import type { SendEmail } from '@scheduler/email-engine';
import type {
  PollEmailPayload,
  ResendMessagePayload,
  SendAuthEmailPayload,
  TestSendPayload,
} from '@scheduler/jobs';

import { sendAuthEmail } from '../mail/auth-email';
import { sendPollEmail } from '../mail/poll-email';
import type { JobProcessor, WorkerContext } from '../worker-factory';

export interface EmailProcessorDeps {
  sendEmail: SendEmail;
  bookingEmail?: (job: Job, context: WorkerContext) => Promise<unknown>;
  /** Phase 7 outbox sweeper (`sweep-outbox`, every minute). */
  sweepOutbox?: () => Promise<unknown>;
  /** Phase 10 M6: the message log's resend and test send. */
  adminEmail?: {
    resend: (payload: ResendMessagePayload) => Promise<unknown>;
    testSend: (payload: TestSendPayload) => Promise<unknown>;
  };
}

/** Errors that retrying cannot fix: a bug in the payload or template data. */
export const isPermanentEmailError = (error: unknown): boolean =>
  error instanceof TemplateDataError ||
  error instanceof CategoryMismatchError ||
  error instanceof InvalidRecipientError;

/**
 * `email` queue (worker side). Auth emails are stored through the engine (`sendEmail()`), which
 * the mailer then delivers; transient errors (DB down) throw so BullMQ retries, invalid data
 * becomes UnrecoverableError (dead-lettered, link redacted).
 */
export function createEmailProcessor({
  sendEmail,
  bookingEmail,
  sweepOutbox,
  adminEmail,
}: EmailProcessorDeps): JobProcessor {
  return async (job: Job, context: WorkerContext) => {
    if (job.name === 'booking-email' && bookingEmail !== undefined)
      return bookingEmail(job, context);
    if (job.name === 'sweep-outbox' && sweepOutbox !== undefined) return sweepOutbox();
    if (job.name === 'resend-message' && adminEmail !== undefined) {
      return adminEmail.resend(job.data as ResendMessagePayload);
    }
    if (job.name === 'test-send' && adminEmail !== undefined) {
      return adminEmail.testSend(job.data as TestSendPayload);
    }
    if (job.name === 'poll-email') {
      const payload = job.data as PollEmailPayload;
      try {
        const result = await sendPollEmail(sendEmail, payload, job.id);
        context.logger.info({ kind: payload.kind, ...result }, 'Poll email queued');
        return result;
      } catch (error) {
        if (isPermanentEmailError(error)) throw new UnrecoverableError((error as Error).message);
        throw error;
      }
    }
    if (job.name !== 'send-auth') {
      context.logger.warn({ jobName: job.name }, 'Unknown email job name received');
      return { status: 'unknown_job' };
    }

    const payload = job.data as SendAuthEmailPayload;
    try {
      const result = await sendAuthEmail(sendEmail, payload, job.id);
      context.logger.info({ kind: payload.kind, ...result }, 'Auth email queued');
      return result;
    } catch (error) {
      if (isPermanentEmailError(error)) throw new UnrecoverableError((error as Error).message);
      throw error;
    }
  };
}
