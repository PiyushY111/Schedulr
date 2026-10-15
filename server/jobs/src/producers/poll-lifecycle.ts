import type { JobsOptions } from 'bullmq';

import { enqueue } from '../create-queue';
import type { QueueName } from '../names';

/** The slice of the maintenance queue that schedules and moves a poll's lifecycle jobs. */
export interface PollJobsQueueLike {
  readonly name: typeof QueueName.MAINTENANCE;
  add(name: string, data: unknown, opts?: JobsOptions): Promise<unknown>;
  /** BullMQ `Queue.remove(jobId)`: drops a waiting or delayed job (no-op when there is none). */
  remove(jobId: string): Promise<unknown>;
}

const HOUR_MS = 3_600_000;
/** The reminder goes a day before voting closes. */
export const POLL_REMINDER_LEAD_MS = 24 * HOUR_MS;
/** …unless that moment is less than an hour away (or past): then there is none. */
const REMINDER_MIN_AHEAD_MS = HOUR_MS;

/** BullMQ refuses `:` in custom job ids. */
export const pollReminderJobId = (pollId: string) => `poll-reminder_${pollId}`;
export const pollCloseJobId = (pollId: string) => `poll-close_${pollId}`;

const options = (jobId: string, delay: number): JobsOptions => ({
  jobId,
  delay: Math.max(0, delay),
  attempts: 5,
  backoff: { type: 'exponential', delay: 10_000 },
  removeOnComplete: true,
  removeOnFail: 100,
});

/** Removes a poll's reminder and close jobs (cancelled or finalized poll; or before a move). */
export async function cancelPollJobs(queue: PollJobsQueueLike, pollId: string): Promise<void> {
  await queue.remove(pollReminderJobId(pollId));
  await queue.remove(pollCloseJobId(pollId));
}

/**
 * Phase 11 M5: the reminder a day before the deadline (skipped when less than an hour away) and
 * the close at the deadline. Deterministic ids: scheduling again (a later deadline) replaces them.
 */
export async function schedulePollJobs(
  queue: PollJobsQueueLike,
  { pollId, deadline }: { pollId: string; deadline: number },
  now: number,
): Promise<void> {
  await cancelPollJobs(queue, pollId);
  const remindAt = deadline - POLL_REMINDER_LEAD_MS;
  if (remindAt - now >= REMINDER_MIN_AHEAD_MS) {
    await enqueue(
      queue,
      'poll-reminder',
      { pollId },
      options(pollReminderJobId(pollId), remindAt - now),
    );
  }
  await enqueue(queue, 'poll-close', { pollId }, options(pollCloseJobId(pollId), deadline - now));
}
