import { UnrecoverableError } from 'bullmq';
import type { Job } from 'bullmq';

import { MailerError } from '@scheduler/email-engine';
import type { MailerPort } from '@scheduler/email-engine';
import type { SendAuthEmailPayload } from '@scheduler/jobs';

import { renderAuthEmail } from '../mail/auth-templates';
import type { JobProcessor, WorkerContext } from '../worker-factory';

/**
 * `email` queue. The payload was validated by worker-factory. Transient mailer errors throw so
 * BullMQ retries; permanent ones become UnrecoverableError (dead-lettered, link redacted).
 */
export function createEmailProcessor(
  mailer: MailerPort,
  bookingEmail?: (job: Job, context: WorkerContext) => Promise<unknown>,
): JobProcessor {
  return async (job: Job, context: WorkerContext) => {
    if (job.name === 'booking-email' && bookingEmail !== undefined)
      return bookingEmail(job, context);
    if (job.name !== 'send-auth') {
      context.logger.warn({ jobName: job.name }, 'Unknown email job name received');
      return { status: 'unknown_job' };
    }

    const { kind, to, data } = job.data as SendAuthEmailPayload;
    const rendered = renderAuthEmail(kind, data);
    try {
      const { messageId } = await mailer.send({
        ...rendered,
        to,
        category: 'auth',
        ...(job.id === undefined ? {} : { dedupeKey: job.id }),
      });
      context.logger.info({ kind, messageId }, 'Auth email sent');
      return { messageId };
    } catch (error) {
      if (error instanceof MailerError && error.permanent) {
        throw new UnrecoverableError(error.message);
      }
      throw error;
    }
  };
}
