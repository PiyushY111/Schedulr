import { randomUUID } from 'node:crypto';

import type { JobsOptions } from 'bullmq';

import { enqueue } from '../create-queue';
import type { QueueName } from '../names';
import type { PollEmailPayload } from '../polls';

/** The slice of the email queue the API needs for poll emails. */
export interface PollEmailQueueLike {
  readonly name: typeof QueueName.EMAIL;
  add(name: string, data: unknown, opts?: JobsOptions): Promise<unknown>;
}

/** Failed poll emails are kept a week for inspection (their link is redacted). */
const KEEP_FAILED_SEC = 7 * 24 * 60 * 60;

/** Phase 11 M4: one poll email; each call is its own message (a re-sent link is a new one). */
export const enqueuePollEmail = (queue: PollEmailQueueLike, payload: PollEmailPayload) =>
  enqueue(queue, 'poll-email', payload, {
    // BullMQ refuses `:` in custom job ids.
    jobId: `poll-email_${payload.kind}_${randomUUID()}`,
    attempts: 5,
    backoff: { type: 'exponential', delay: 5_000 },
    removeOnComplete: true,
    removeOnFail: { age: KEEP_FAILED_SEC },
  });
