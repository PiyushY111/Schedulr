import type { JobsOptions } from 'bullmq';

import { enqueue } from '../create-queue';
import type { QueueName } from '../names';

/** The slice of the maintenance queue the API needs to schedule a hold's expiry. */
export interface HoldQueueLike {
  readonly name: typeof QueueName.MAINTENANCE;
  add(name: string, data: unknown, opts?: JobsOptions): Promise<unknown>;
}

/** BullMQ refuses `:` in custom job ids. */
export const holdExpireJobId = (holdId: string) => `hold-expire_${holdId}`;

/**
 * Phase 11 M1: when a durable hold runs out, bump the owner's slots cache so the time shows again.
 * A hold is inactive from `expiresAt` whether or not this runs; the job only refreshes the cache.
 */
export const enqueueHoldExpire = (
  queue: HoldQueueLike,
  payload: { holdId: string; ownerId: string },
  { expiresAt, now }: { expiresAt: number; now: number },
) =>
  enqueue(queue, 'hold-expire', payload, {
    jobId: holdExpireJobId(payload.holdId),
    delay: Math.max(0, expiresAt - now),
    removeOnComplete: true,
    removeOnFail: 100,
  });
