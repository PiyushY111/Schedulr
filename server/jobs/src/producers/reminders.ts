import type { JobsOptions } from 'bullmq';

import { enqueue } from '../create-queue';
import type { QueueName } from '../names';
import type { JobPayload } from '../payloads';

interface JobLike {
  getState(): Promise<string>;
  remove(): Promise<void>;
}

/** The slice of a BullMQ `Queue` the reminder producers need. */
export interface RemindersQueueLike {
  readonly name: typeof QueueName.REMINDERS;
  add(name: string, data: unknown, opts?: JobsOptions): Promise<unknown>;
  getJob(jobId: string): Promise<JobLike | undefined>;
}

export type SendReminderPayload = JobPayload<typeof QueueName.REMINDERS, 'send-reminder'>;
export type SendFollowUpPayload = JobPayload<typeof QueueName.REMINDERS, 'send-follow-up'>;

const LIVE_STATES = new Set([
  'waiting',
  'waiting-children',
  'delayed',
  'prioritized',
  'active',
  'paused',
]);

/** A few crash retries; the email itself is deduped by the job id. */
export const reminderJobOptions = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 5_000 },
  removeOnComplete: true,
} as const satisfies JobsOptions;

export async function reminderJobExists(
  queue: RemindersQueueLike,
  jobId: string,
): Promise<boolean> {
  const job = await queue.getJob(jobId);
  return job !== undefined && LIVE_STATES.has(await job.getState());
}

/** A delayed job under its deterministic id: a no-op while one is pending. */
async function enqueueOnce<J extends 'send-reminder' | 'send-follow-up'>(
  queue: RemindersQueueLike,
  name: J,
  jobId: string,
  payload: JobPayload<typeof QueueName.REMINDERS, J>,
  delayMs: number,
): Promise<void> {
  const existing = await queue.getJob(jobId);
  if (existing !== undefined) {
    if (LIVE_STATES.has(await existing.getState())) return;
    await existing.remove();
  }
  await enqueue(queue, name, payload, { ...reminderJobOptions, jobId, delay: delayMs });
}

/** Adds a delayed reminder under its deterministic id: a no-op while one is pending. */
export const enqueueReminder = (
  queue: RemindersQueueLike,
  jobId: string,
  payload: SendReminderPayload,
  delayMs: number,
): Promise<void> => enqueueOnce(queue, 'send-reminder', jobId, payload, delayMs);

/** Phase 10 M3: the post-meeting follow-up, on the same queue and terms as reminders. */
export const enqueueFollowUp = (
  queue: RemindersQueueLike,
  jobId: string,
  payload: SendFollowUpPayload,
  delayMs: number,
): Promise<void> => enqueueOnce(queue, 'send-follow-up', jobId, payload, delayMs);

/** Removes a pending reminder; a missing (or already running) job is fine. */
export async function removeReminder(queue: RemindersQueueLike, jobId: string): Promise<void> {
  const job = await queue.getJob(jobId);
  if (job === undefined || (await job.getState()) === 'active') return;
  await job.remove();
}
