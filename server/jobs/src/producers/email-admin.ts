import type { JobsOptions } from 'bullmq';

import { enqueue } from '../create-queue';
import type { ResendMessagePayload, TestSendPayload } from '../email-admin';
import type { QueueName } from '../names';

/** The slice of a BullMQ `Queue` these producers need (the worker's `email` queue). */
export interface AdminEmailQueueLike {
  readonly name: typeof QueueName.EMAIL;
  add(name: string, data: unknown, opts?: JobsOptions): Promise<unknown>;
}

/** BullMQ refuses `:` in custom job ids. */
export const resendJobId = (messageId: string, n: number) => `resend_${messageId}_${String(n)}`;

const OPTS = { attempts: 3, backoff: { type: 'exponential', delay: 5000 }, removeOnComplete: true };

/** The same message and number queue once (a double click is one resend). */
export const enqueueResend = (queue: AdminEmailQueueLike, payload: ResendMessagePayload) =>
  enqueue(queue, 'resend-message', payload, {
    ...OPTS,
    jobId: resendJobId(payload.messageId, payload.n),
  });

/** Every "Send test" is its own email (the API rate-limits them). */
export const enqueueTestSend = (queue: AdminEmailQueueLike, payload: TestSendPayload) =>
  enqueue(queue, 'test-send', payload, OPTS);
