import type { JobsOptions } from 'bullmq';

import { enqueue } from '../create-queue';
import type { QueueName } from '../names';

/** The slice of a BullMQ `Queue` the API needs to ask the mailer for a re-check. */
export interface EmailDomainQueueLike {
  readonly name: typeof QueueName.EMAIL_DOMAIN;
  add(name: string, data: unknown, opts?: JobsOptions): Promise<unknown>;
}

/** BullMQ refuses `:` in custom job ids. */
export const domainCheckJobId = (domainId: string) => `domain-check_${domainId}`;

/** Phase 10 M9 "Re-check": one pending check per domain (repeat clicks join it). */
export const enqueueDomainCheck = (queue: EmailDomainQueueLike, domainId: string) =>
  enqueue(
    queue,
    'domain-check',
    { domainId },
    {
      jobId: domainCheckJobId(domainId),
      attempts: 2,
      backoff: { type: 'exponential', delay: 10_000 },
      removeOnComplete: true,
      removeOnFail: 50,
    },
  );
