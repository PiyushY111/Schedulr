import type { JobsOptions } from 'bullmq';
import { z } from 'zod';

import { PROVIDER_BACKOFF } from '../calendar';
import { enqueue } from '../create-queue';
import type { QueueName } from '../names';

/** What a push is about. `test` is "Send test" from Settings (no booking). */
export const PUSH_KINDS = ['created', 'rescheduled', 'cancelled', 'test'] as const;
export type PushKind = (typeof PUSH_KINDS)[number];

export const pushSendSchema = z
  .strictObject({ userId: z.uuid(), kind: z.enum(PUSH_KINDS), bookingId: z.uuid().optional() })
  .refine((payload) => payload.kind === 'test' || payload.bookingId !== undefined, {
    message: 'A booking push names its booking',
    path: ['bookingId'],
  });
export type PushSendPayload = z.infer<typeof pushSendSchema>;

/** The slice of a BullMQ `Queue` the push producer needs. */
export interface NotificationsQueueLike {
  readonly name: typeof QueueName.NOTIFICATIONS;
  add(name: string, data: unknown, opts?: JobsOptions): Promise<unknown>;
}

/** BullMQ refuses `:` in custom ids. */
export const pushJobIds = {
  booking: (kind: Exclude<PushKind, 'test'>, bookingId: string) => `push_${kind}_${bookingId}`,
};

/** 429/5xx from a push service retry with its Retry-After (the `provider` backoff). */
export const pushJobOptions = {
  attempts: 5,
  backoff: { type: PROVIDER_BACKOFF, delay: 2000 },
  removeOnComplete: true,
} as const satisfies JobsOptions;

/** A booking's push is sent once per kind (relay retries add nothing); tests always go. */
export const enqueuePush = (queue: NotificationsQueueLike, payload: PushSendPayload) =>
  enqueue(queue, 'push-send', payload, {
    ...pushJobOptions,
    ...(payload.kind === 'test' || payload.bookingId === undefined
      ? {}
      : { jobId: pushJobIds.booking(payload.kind, payload.bookingId) }),
  });
