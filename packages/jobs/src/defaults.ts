import type { DefaultJobOptions } from 'bullmq';

const DAY_SECONDS = 86_400;

/** Namespaces every BullMQ key so the Redis can be shared safely. */
export const QUEUE_PREFIX = 'scheduler';

export const defaultJobOptions = {
  attempts: 5,
  backoff: { type: 'exponential', delay: 1000 },
  removeOnComplete: { age: DAY_SECONDS, count: 1000 },
  removeOnFail: { age: 7 * DAY_SECONDS },
} as const satisfies DefaultJobOptions;
