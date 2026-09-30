import { UnrecoverableError, Worker } from 'bullmq';
import type { Job, MinimalJob, WorkerOptions } from 'bullmq';
import type { Redis } from 'ioredis';
import type { Logger } from 'pino';

import {
  JobPayloadError,
  parseJobPayload,
  PROVIDER_BACKOFF,
  QUEUE_NAMES,
  QUEUE_PREFIX,
  type QueueName,
} from '@scheduler/jobs';

import { recordDeadLetter, redactJobData } from './dead-letter';
import type { Database } from './lib/db';

export interface WorkerContext {
  prisma: Database;
  logger: Logger;
}

export type JobProcessor<T = unknown> = (job: Job, context: WorkerContext) => Promise<T>;

export interface WorkerDeps {
  connection: Redis;
  logger: Logger;
  prisma: Database;
  concurrency?: number;
  /** Jobs per duration across all workers of the queue (e.g. stay under Google's quota). */
  limiter?: WorkerOptions['limiter'];
  skipPayloadValidation?: boolean;
}

const MAX_BACKOFF_MS = 10 * 60_000;

/**
 * BullMQ custom backoff `provider`: exponential from the job's `backoff.delay`, but never sooner
 * than the `Retry-After` a rate-limited provider asked for (`err.retryAfterMs`).
 */
export function providerBackoff(
  attemptsMade: number,
  type: string | undefined,
  err: Error | undefined,
  job: MinimalJob | undefined,
): number {
  if (type !== PROVIDER_BACKOFF) return 0;
  const backoff = job?.opts.backoff;
  const base =
    typeof backoff === 'object' && typeof backoff.delay === 'number' ? backoff.delay : 1000;
  const exponential = Math.min(base * 2 ** Math.max(attemptsMade - 1, 0), MAX_BACKOFF_MS);
  const retryAfter = (err as { retryAfterMs?: unknown } | undefined)?.retryAfterMs;
  return typeof retryAfter === 'number' ? Math.max(retryAfter, exponential) : exponential;
}

/**
 * A failed job stays in Redis (and Bull Board) for a while; strip any token link from it so the
 * raw token cannot be read there. Best effort: the job may already have been removed.
 */
async function scrubFailedJob(job: Job, logger: Logger): Promise<void> {
  const redacted = redactJobData(job.data);
  if (redacted === job.data) return;
  try {
    await job.updateData(redacted);
  } catch (error) {
    logger.warn({ err: error }, 'Could not scrub the failed job payload');
  }
}

export function createWorker(queueName: string, processor: JobProcessor, deps: WorkerDeps): Worker {
  const wrappedProcessor = async (job: Job) => {
    const jobLogger = deps.logger.child({
      queue: queueName,
      jobId: job.id,
      name: job.name,
      attempt: job.attemptsMade + 1,
    });

    if (!deps.skipPayloadValidation && QUEUE_NAMES.includes(queueName as QueueName)) {
      try {
        parseJobPayload(queueName as QueueName, job.name as never, job.data);
      } catch (err) {
        if (err instanceof JobPayloadError) {
          jobLogger.error({ err }, 'Job payload validation failed; marking unrecoverable');
          throw new UnrecoverableError(err.message);
        }
        throw err;
      }
    }

    return processor(job, { prisma: deps.prisma, logger: jobLogger });
  };

  const worker = new Worker(queueName, wrappedProcessor, {
    connection: deps.connection,
    concurrency: deps.concurrency ?? 5,
    prefix: QUEUE_PREFIX,
    settings: { backoffStrategy: providerBackoff },
    ...(deps.limiter === undefined ? {} : { limiter: deps.limiter }),
  });

  worker.on('failed', (job, err) => {
    void (async () => {
      if (!job) return;

      const jobLogger = deps.logger.child({
        queue: queueName,
        jobId: job.id,
        name: job.name,
        attempt: job.attemptsMade,
      });

      const isUnrecoverable =
        err instanceof UnrecoverableError || err.name === 'UnrecoverableError';
      const maxAttempts = job.opts.attempts ?? 1;
      const isExhausted = job.attemptsMade >= maxAttempts;

      if (isUnrecoverable || isExhausted) {
        await recordDeadLetter(deps.prisma, job, err, jobLogger);
        await scrubFailedJob(job, jobLogger);
      } else {
        jobLogger.warn(
          {
            queue: queueName,
            jobId: job.id,
            name: job.name,
            attempt: job.attemptsMade,
            maxAttempts,
            err: err.message,
          },
          'Job attempt failed; scheduled for retry',
        );
      }
    })();
  });

  worker.on('error', (err) => {
    deps.logger.error({ err, queue: queueName }, 'Worker connection error');
  });

  return worker;
}
