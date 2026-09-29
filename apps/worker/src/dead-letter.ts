import type { Logger } from 'pino';

import type { PrismaClient } from '@scheduler/db';

export interface DeadLetterJobInput {
  queueName: string;
  id?: string | undefined;
  name: string;
  data: unknown;
  stacktrace?: string[] | null | undefined;
  attemptsMade: number;
}

export async function recordDeadLetter(
  prisma: PrismaClient,
  job: DeadLetterJobInput,
  err: unknown,
  logger: Logger,
): Promise<void> {
  const jobId = job.id ?? 'unknown';
  const failedReason = err instanceof Error ? err.message : String(err);
  const stacktrace =
    Array.isArray(job.stacktrace) && job.stacktrace.length > 0
      ? job.stacktrace
      : err instanceof Error && err.stack
        ? [err.stack]
        : [];

  try {
    await prisma.deadLetterJob.upsert({
      where: {
        queue_jobId: {
          queue: job.queueName,
          jobId,
        },
      },
      create: {
        queue: job.queueName,
        jobId,
        name: job.name,
        data: job.data ?? {},
        failedReason,
        stacktrace,
        attemptsMade: job.attemptsMade,
      },
      update: {
        name: job.name,
        data: job.data ?? {},
        failedReason,
        stacktrace,
        attemptsMade: job.attemptsMade,
        failedAt: new Date(),
      },
    });

    logger.error(
      {
        queue: job.queueName,
        jobId,
        name: job.name,
        attemptsMade: job.attemptsMade,
        failedReason,
      },
      'Job permanently failed; recorded to dead-letter storage',
    );
  } catch (dbError) {
    logger.error(
      {
        err: dbError,
        originalError: err,
        queue: job.queueName,
        jobId,
      },
      'Failed to record dead-letter job in PostgreSQL',
    );
  }
}
