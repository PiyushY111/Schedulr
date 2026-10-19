import type { JobsOptions } from 'bullmq';

import { enqueue } from '../create-queue';
import type { QueueName } from '../names';

/** The slice of the maintenance queue the waitlist uses. */
export interface WaitlistJobsQueueLike {
  readonly name: typeof QueueName.MAINTENANCE;
  add(name: string, data: unknown, opts?: JobsOptions): Promise<unknown>;
  /** BullMQ `Queue.remove(jobId)`: drops a waiting or delayed job (no-op when there is none). */
  remove(jobId: string): Promise<unknown>;
}

/** BullMQ refuses `:` in custom job ids. */
export const waitlistJobIds = {
  offer: (eventTypeId: string, slotStartUtc: number) =>
    `waitlist-offer_${eventTypeId}_${String(slotStartUtc)}`,
  manualOffer: (entryId: string, at: number) => `waitlist-offer_${entryId}_m${String(at)}`,
  expire: (entryId: string) => `waitlist-expire_${entryId}`,
  joined: (entryId: string) => `waitlist-joined_${entryId}`,
};

/** A second release of the same time a moment later rides on the queued job. */
const OFFER_COALESCE_MS = 2000;
const retries = {
  attempts: 5,
  backoff: { type: 'exponential', delay: 5000 },
  removeOnComplete: true,
  removeOnFail: 100,
} as const;

/**
 * Phase 13 M6: a time freed up — offer it to the first one waiting. One job per event and time
 * while it waits (the id coalesces); `entryId`: the owner's "offer now" for one entry.
 */
export async function enqueueWaitlistOffer(
  queue: WaitlistJobsQueueLike,
  offer: { eventTypeId: string; slotStartUtc: number; entryId?: string | undefined },
  now: number,
): Promise<void> {
  const manual = offer.entryId !== undefined;
  await enqueue(queue, 'waitlist-offer', offer, {
    ...retries,
    jobId: manual
      ? waitlistJobIds.manualOffer(offer.entryId ?? '', now)
      : waitlistJobIds.offer(offer.eventTypeId, offer.slotStartUtc),
    delay: manual ? 0 : OFFER_COALESCE_MS,
  });
}

/** The offer's window ends at `expiresAt` (the 5-minute sweep catches a lost job). */
export async function scheduleWaitlistExpiry(
  queue: WaitlistJobsQueueLike,
  entryId: string,
  expiresAt: number,
  now: number,
): Promise<void> {
  const jobId = waitlistJobIds.expire(entryId);
  await queue.remove(jobId);
  await enqueue(
    queue,
    'waitlist-expire',
    { entryId },
    { ...retries, jobId, delay: Math.max(0, expiresAt - now) },
  );
}

/** Claimed or left: the expiry job has nothing left to do. */
export async function cancelWaitlistExpiry(
  queue: WaitlistJobsQueueLike,
  entryId: string,
): Promise<void> {
  await queue.remove(waitlistJobIds.expire(entryId));
}

/** "You are on the waitlist", with the encrypted leave token. */
export async function enqueueWaitlistJoined(
  queue: WaitlistJobsQueueLike,
  payload: { entryId: string; leave: string },
): Promise<void> {
  await enqueue(queue, 'waitlist-joined', payload, {
    ...retries,
    jobId: waitlistJobIds.joined(payload.entryId),
  });
}
