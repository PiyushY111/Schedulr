import type { JobsOptions } from 'bullmq';

import { enqueue } from '../create-queue';
import type { QueueName } from '../names';

/** The slice of the maintenance queue that schedules and drops a request's expiry. */
export interface ApprovalJobsQueueLike {
  readonly name: typeof QueueName.MAINTENANCE;
  add(name: string, data: unknown, opts?: JobsOptions): Promise<unknown>;
  /** BullMQ `Queue.remove(jobId)`: drops a waiting or delayed job (no-op when there is none). */
  remove(jobId: string): Promise<unknown>;
}

/** A one-on-one request is its booking; a group request is one attendee of a session. */
export interface ApprovalTarget {
  bookingId: string;
  attendeeId?: string | undefined;
}

/** BullMQ refuses `:` in custom job ids. */
export const approvalExpireJobId = ({ bookingId, attendeeId }: ApprovalTarget) =>
  `approval-expire_${attendeeId ?? bookingId}`;

/**
 * Phase 12 M2: expire the request at `expiresAt`. Deterministic id, so scheduling again replaces
 * the job; the worker's 10-minute sweep catches any job Redis lost.
 */
export async function scheduleApprovalExpiry(
  queue: ApprovalJobsQueueLike,
  target: ApprovalTarget,
  expiresAt: number,
  now: number,
): Promise<void> {
  const jobId = approvalExpireJobId(target);
  await queue.remove(jobId);
  const options: JobsOptions = {
    jobId,
    delay: Math.max(0, expiresAt - now),
    attempts: 5,
    backoff: { type: 'exponential', delay: 10_000 },
    removeOnComplete: true,
    removeOnFail: 100,
  };
  const data = {
    bookingId: target.bookingId,
    ...(target.attendeeId === undefined ? {} : { attendeeId: target.attendeeId }),
  };
  await enqueue(queue, 'approval-expire', data, options);
}

/** The owner decided (or the invitee withdrew): the expiry job has nothing left to do. */
export async function cancelApprovalExpiry(
  queue: ApprovalJobsQueueLike,
  target: ApprovalTarget,
): Promise<void> {
  await queue.remove(approvalExpireJobId(target));
}
