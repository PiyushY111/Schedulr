import type { JobsOptions } from 'bullmq';

import { PROVIDER_BACKOFF } from '../calendar';
import { enqueue } from '../create-queue';
import type { QueueName } from '../names';
import type { BookingPushKind, PushSendPayload } from '../notifications';

/** The slice of a BullMQ `Queue` the push producer needs. */
export interface NotificationsQueueLike {
  readonly name: typeof QueueName.NOTIFICATIONS;
  add(name: string, data: unknown, opts?: JobsOptions): Promise<unknown>;
}

/** BullMQ refuses `:` in custom ids. */
export const pushJobIds = {
  booking: (kind: BookingPushKind, bookingId: string) => `push_${kind}_${bookingId}`,
};

/** 429/5xx from a push service retry with its Retry-After (the `provider` backoff). */
export const pushJobOptions = {
  attempts: 5,
  backoff: { type: PROVIDER_BACKOFF, delay: 2000 },
  removeOnComplete: true,
} as const satisfies JobsOptions;

const isBookingPush = (
  payload: PushSendPayload,
): payload is PushSendPayload & { kind: BookingPushKind; bookingId: string } =>
  payload.bookingId !== undefined && payload.kind !== 'test' && payload.kind !== 'alert';

/** A booking's push is sent once per kind (relay retries add nothing); tests and alerts always go. */
export const enqueuePush = (queue: NotificationsQueueLike, payload: PushSendPayload) =>
  enqueue(queue, 'push-send', payload, {
    ...pushJobOptions,
    ...(isBookingPush(payload)
      ? { jobId: pushJobIds.booking(payload.kind, payload.bookingId) }
      : {}),
  });
