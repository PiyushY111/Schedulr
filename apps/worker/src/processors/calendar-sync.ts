import type { Job } from 'bullmq';

import type { JobProcessor, WorkerContext } from '../worker-factory';

export const calendarSyncProcessor: JobProcessor = async (job: Job, context: WorkerContext) => {
  await Promise.resolve();
  context.logger.info(
    { jobName: job.name, jobId: job.id },
    'Calendar-sync processor placeholder invoked',
  );
  return { status: 'noop' };
};
