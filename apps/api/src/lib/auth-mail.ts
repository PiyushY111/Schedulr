import type { Queue } from 'bullmq';

import { enqueue, QueueName } from '@scheduler/jobs';
import type { SendAuthEmailPayload } from '@scheduler/jobs';

const ATTEMPTS = 5;
const KEEP_FAILED_SEC = 86_400;

export interface AuthEmail extends SendAuthEmailPayload {
  /**
   * Makes the job id, so the same email is never queued twice: the token id for link emails,
   * or an event id for notices. BullMQ ids cannot contain ":", hence the hyphens.
   */
  dedupeId: string;
}

/**
 * Queues an auth email for the worker. The payload carries a live token link, so the job is
 * dropped as soon as it completes and kept only a day on failure (never lingers in Bull Board).
 */
export async function enqueueAuthEmail(
  queue: Pick<Queue, 'name' | 'add'>,
  { dedupeId, ...payload }: AuthEmail,
): Promise<void> {
  if (queue.name !== QueueName.EMAIL) {
    throw new Error(`Auth emails go on the "${QueueName.EMAIL}" queue, not "${queue.name}"`);
  }
  const emailQueue = { name: QueueName.EMAIL, add: queue.add.bind(queue) };
  await enqueue(emailQueue, 'send-auth', payload, {
    jobId: `send-auth-${payload.kind}-${dedupeId}`,
    attempts: ATTEMPTS,
    removeOnComplete: true,
    removeOnFail: { age: KEEP_FAILED_SEC },
  });
}
