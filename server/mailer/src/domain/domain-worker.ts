import { UnrecoverableError, Worker } from 'bullmq';
import type { Job, Queue } from 'bullmq';
import type { Redis } from 'ioredis';

import { JobPayloadError, parseJobPayload, QUEUE_PREFIX, QueueName } from '@scheduler/jobs';

import type { Logger } from '../logger';

import type { DomainJobs } from './domain-jobs';

export const DOMAIN_CHECK_SCHEDULER_ID = 'email-domain:daily-check';
export const BLOCKLIST_SCHEDULER_ID = 'email-domain:blocklists';

const SCHEDULED = { removeOnComplete: true, removeOnFail: 50 };

/** `email-domain` jobs (Phase 10 M9). Bad payloads and unknown names are not retried. */
export function createDomainJobProcessor(jobs: Pick<DomainJobs, 'domainCheck' | 'blocklistCheck'>) {
  return async (job: Job): Promise<unknown> => {
    try {
      if (job.name === 'domain-check') {
        const { domainId } = parseJobPayload(QueueName.EMAIL_DOMAIN, 'domain-check', job.data);
        await jobs.domainCheck(domainId);
        return { domainId: domainId ?? 'all' };
      }
      if (job.name === 'blocklist-check') {
        parseJobPayload(QueueName.EMAIL_DOMAIN, 'blocklist-check', job.data);
        await jobs.blocklistCheck();
        return { done: true };
      }
      throw new UnrecoverableError(`Unknown email-domain job "${job.name}"`);
    } catch (error) {
      if (error instanceof JobPayloadError) throw new UnrecoverableError(error.message);
      throw error;
    }
  };
}

/** Daily: DNS checks and rotation progress at 05:00 UTC, blocklists at 05:30 UTC. */
export async function registerDomainSchedulers(
  queue: Pick<Queue, 'upsertJobScheduler'>,
  logger: Pick<Logger, 'info'>,
): Promise<void> {
  await queue.upsertJobScheduler(
    DOMAIN_CHECK_SCHEDULER_ID,
    { pattern: '0 5 * * *', tz: 'UTC' },
    { name: 'domain-check', data: {}, opts: SCHEDULED },
  );
  await queue.upsertJobScheduler(
    BLOCKLIST_SCHEDULER_ID,
    { pattern: '30 5 * * *', tz: 'UTC' },
    { name: 'blocklist-check', data: {}, opts: SCHEDULED },
  );
  logger.info(
    { schedulers: [DOMAIN_CHECK_SCHEDULER_ID, BLOCKLIST_SCHEDULER_ID] },
    'Registered the email domain schedulers',
  );
}

/** One job at a time: checks are slow DNS round trips, never urgent. */
export function createDomainWorker(deps: {
  connection: Redis;
  jobs: DomainJobs;
  logger: Logger;
}): Worker {
  const worker = new Worker(QueueName.EMAIL_DOMAIN, createDomainJobProcessor(deps.jobs), {
    connection: deps.connection,
    concurrency: 1,
    prefix: QUEUE_PREFIX,
  });
  worker.on('failed', (job, error) => {
    deps.logger.warn({ jobId: job?.id, name: job?.name, err: error.message }, 'Domain job failed');
  });
  worker.on('error', (error) => {
    deps.logger.error({ err: error }, 'Domain worker connection error');
  });
  return worker;
}
