import type { JobsOptions } from 'bullmq';

import { bookingEmailJobOptions, bookingJobIds } from '../booking-events';
import type { BookingEmailPayload } from '../booking-events';
import { enqueue } from '../create-queue';
import type { QueueName } from '../names';

interface NamedQueue<N extends QueueName> {
  readonly name: N;
  add(name: string, data: unknown, opts?: JobsOptions): Promise<unknown>;
}

/** Wakes the outbox relay right after a commit; the repeatable relay is the safety net. */
export const nudgeRelay = (queue: NamedQueue<typeof QueueName.DOMAIN_EVENTS>) =>
  enqueue(
    queue,
    'relay',
    {},
    { jobId: bookingJobIds.relayNudge, removeOnComplete: true, removeOnFail: true },
  );

export const enqueueBookingEmail = (
  queue: NamedQueue<typeof QueueName.EMAIL>,
  payload: BookingEmailPayload,
) =>
  enqueue(queue, 'booking-email', payload, {
    ...bookingEmailJobOptions,
    jobId: bookingJobIds.email(payload),
  });

export const enqueueAvailabilityInvalidate = (
  queue: NamedQueue<typeof QueueName.MAINTENANCE>,
  hostId: string,
  eventId: string,
) =>
  enqueue(
    queue,
    'availability-invalidate',
    { hostId },
    { jobId: bookingJobIds.invalidate(hostId, eventId), removeOnComplete: true },
  );
