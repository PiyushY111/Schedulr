import type { JobsOptions } from 'bullmq';

import { enqueue } from '../create-queue';
import type { QueueName } from '../names';
import type { JobPayload } from '../payloads';

interface JobLike {
  getState(): Promise<string>;
  remove(): Promise<void>;
}

/** The slice of a BullMQ `Queue` the email producers need (a real Queue satisfies it). */
export interface EmailQueueLike {
  readonly name: typeof QueueName.EMAIL_DELIVERY;
  add(name: string, data: unknown, opts?: JobsOptions): Promise<unknown>;
  getJob(jobId: string): Promise<JobLike | undefined>;
}

/** BullMQ refuses `:` in custom job ids. */
export const emailJobIds = {
  deliver: (messageId: string) => `deliver_${messageId}`,
};

/** States in which a deliver job will still run: adding another would be a duplicate. */
const PENDING_STATES = new Set([
  'waiting',
  'waiting-children',
  'delayed',
  'prioritized',
  'active',
  'paused',
]);

/**
 * Crash retries only (an exception in the processor). SMTP 4xx retries are scheduled by the
 * engine itself with `nextAttemptAt` (Phase 7 D5); exhausted jobs are dead-lettered.
 */
const DELIVER_ATTEMPTS = 3;

export interface DeliveryOptions {
  /** 1 (account) … 3 (reminder): lower runs first. */
  priority: number;
  delayMs?: number;
}

export async function hasPendingDelivery(
  queue: EmailQueueLike,
  messageId: string,
): Promise<boolean> {
  const job = await queue.getJob(emailJobIds.deliver(messageId));
  return job !== undefined && PENDING_STATES.has(await job.getState());
}

/**
 * Queues delivery of a stored message under the deterministic id `deliver_<messageId>`: a no-op
 * while a pending job exists; a finished (failed) one is replaced so a retry can run.
 */
export async function enqueueDelivery(
  queue: EmailQueueLike,
  messageId: string,
  { priority, delayMs = 0 }: DeliveryOptions,
): Promise<void> {
  const jobId = emailJobIds.deliver(messageId);
  const existing = await queue.getJob(jobId);
  if (existing !== undefined) {
    if (PENDING_STATES.has(await existing.getState())) return;
    await existing.remove();
  }
  await enqueue(
    queue,
    'deliver',
    { messageId },
    {
      jobId,
      priority,
      delay: delayMs,
      attempts: DELIVER_ATTEMPTS,
      removeOnComplete: true,
    },
  );
}

export type InboundPayload = JobPayload<typeof QueueName.EMAIL_DELIVERY, 'inbound'>;

/** Hands a received report to the mailer worker (a few retries; parse bugs dead-letter it). */
export async function enqueueInbound(
  queue: EmailQueueLike,
  payload: InboundPayload,
): Promise<void> {
  await enqueue(queue, 'inbound', payload, {
    attempts: 3,
    backoff: { type: 'exponential', delay: 5_000 },
    removeOnComplete: true,
  });
}
