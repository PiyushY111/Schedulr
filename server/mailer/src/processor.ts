import { DelayedError, UnrecoverableError, Worker } from 'bullmq';
import type { Job } from 'bullmq';
import type { Redis } from 'ioredis';

import { recordFailure } from '@scheduler/email-engine';
import type { Clock, EmailStore } from '@scheduler/email-engine';
import { JobPayloadError, parseJobPayload, QUEUE_PREFIX, QueueName } from '@scheduler/jobs';
import type { InboundPayload } from '@scheduler/jobs';

import type { Logger } from './logger';
import type { Deliver, DeliverResult } from './outbound/deliver';
import type { MailerRepository } from './repository';

export type InboundHandler = (payload: InboundPayload) => Promise<unknown>;

export interface ProcessorDeps {
  deliver: Deliver;
  /** Phase 7 M5: parses DSN/ARF reports from the bounce listener. */
  inbound?: InboundHandler;
}

/** When the job should run again instead of completing (the message keeps one job id). */
export function delayUntil(result: DeliverResult): number | null {
  if (result.status === 'DEFERRED') return result.retryAt;
  if (result.status === 'POSTPONED') return result.until;
  return null;
}

/**
 * `email-delivery` jobs. A deferred or postponed message keeps its job (`deliver_<id>`), moved to
 * the delayed set: BullMQ's own attempts stay for crashes only (Phase 7 D5).
 */
export function createDeliveryProcessor({ deliver, inbound }: ProcessorDeps) {
  return async (job: Job, token?: string): Promise<unknown> => {
    try {
      if (job.name === 'deliver') {
        const { messageId } = parseJobPayload(QueueName.EMAIL_DELIVERY, 'deliver', job.data);
        const result = await deliver(messageId);
        const until = delayUntil(result);
        if (until !== null && token !== undefined) {
          await job.moveToDelayed(until, token);
          throw new DelayedError();
        }
        return result;
      }
      if (job.name === 'inbound' && inbound !== undefined) {
        return await inbound(parseJobPayload(QueueName.EMAIL_DELIVERY, 'inbound', job.data));
      }
      throw new UnrecoverableError(`Unknown email-delivery job "${job.name}"`);
    } catch (error) {
      if (error instanceof JobPayloadError) throw new UnrecoverableError(error.message);
      throw error;
    }
  };
}

export interface MailerWorkerDeps extends ProcessorDeps {
  connection: Redis;
  concurrency: number;
  store: EmailStore;
  clock: Clock;
  repository: Pick<MailerRepository, 'recordDeadLetter'>;
  logger: Logger;
}

/**
 * The mailer's BullMQ worker. A job that keeps crashing ends in DeadLetterJob, and its message is
 * marked FAILED so the owner sees it (a message stuck before SENDING stays for the sweeper).
 */
export function createMailerWorker(deps: MailerWorkerDeps): Worker {
  const worker = new Worker(QueueName.EMAIL_DELIVERY, createDeliveryProcessor(deps), {
    connection: deps.connection,
    concurrency: deps.concurrency,
    prefix: QUEUE_PREFIX,
  });

  worker.on('failed', (job, error) => {
    if (job === undefined) return;
    const exhausted =
      error instanceof UnrecoverableError || job.attemptsMade >= (job.opts.attempts ?? 1);
    if (!exhausted) {
      deps.logger.warn(
        { jobId: job.id, err: error.message },
        'Delivery job failed; BullMQ will retry',
      );
      return;
    }
    void (async () => {
      try {
        await deps.repository.recordDeadLetter({
          queue: QueueName.EMAIL_DELIVERY,
          jobId: job.id ?? 'unknown',
          name: job.name,
          // Inbound payloads are raw mail: keep only the envelope facts.
          data: job.name === 'inbound' ? { redacted: true } : job.data,
          failedReason: error.message,
          stacktrace: job.stacktrace ?? [],
          attemptsMade: job.attemptsMade,
        });
        const messageId = (job.data as { messageId?: unknown }).messageId;
        if (job.name === 'deliver' && typeof messageId === 'string') {
          await recordFailure(
            { store: deps.store, clock: deps.clock },
            {
              messageId,
              from: ['SENDING', 'DEFERRED'],
              detail: { reason: 'crashed', error: error.message },
            },
          );
        }
        deps.logger.error({ jobId: job.id, err: error.message }, 'Delivery job dead-lettered');
      } catch (recordError) {
        deps.logger.error(
          { err: recordError, jobId: job.id },
          'Could not dead-letter a delivery job',
        );
      }
    })();
  });
  worker.on('error', (error) => {
    deps.logger.error({ err: error }, 'Mailer worker connection error');
  });
  return worker;
}
