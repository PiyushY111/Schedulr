import { Queue } from 'bullmq';
import type { JobsOptions } from 'bullmq';
import type { Redis } from 'ioredis';

import { defaultJobOptions, QUEUE_PREFIX } from './defaults';
import type { QueueName } from './names';
import { parseJobPayload } from './payloads';
import type { JobName, JobPayload } from './payloads';

export function createQueue(name: QueueName, connection: Redis): Queue {
  return new Queue(name, { connection, prefix: QUEUE_PREFIX, defaultJobOptions });
}

interface QueueLike<Q extends QueueName> {
  readonly name: Q;
  add(name: string, data: unknown, opts?: JobsOptions): Promise<unknown>;
}

/** Adds a job only after its payload passes the shared schema. */
export async function enqueue<Q extends QueueName, J extends JobName<Q>>(
  queue: QueueLike<Q>,
  jobName: J,
  payload: JobPayload<Q, J>,
  opts?: JobsOptions,
): Promise<void> {
  const data = parseJobPayload(queue.name, jobName, payload);
  await queue.add(jobName, data, opts);
}
