import type { Job } from 'bullmq';

import type { PushSendPayload } from '@scheduler/jobs';
import type { EpochMs } from '@scheduler/scheduling/time';

import type { Clock } from '../../lib/clock';
import type { JobProcessor, WorkerContext } from '../../worker-factory';

import { alertPushPayload, bookingPushPayload, testPushPayload, topicOf } from './payload';
import type { PushBooking, PushReader } from './payload';

export interface StoredSubscription {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  failureCount: number;
}

export interface PushRepository {
  subscriptions: (userId: string) => Promise<StoredSubscription[]>;
  booking: (bookingId: string) => Promise<(PushBooking & PushReader) | null>;
  markSuccess: (id: string, at: EpochMs) => Promise<void>;
  /** The new failure count. */
  recordFailure: (id: string) => Promise<number>;
  remove: (id: string) => Promise<void>;
  /** Deletes subscriptions past `expiresAt` or failing for good; the count. */
  cleanup: (now: EpochMs) => Promise<number>;
}

/** `web-push` behind a seam: always resolves with the push service's status. */
export interface PushSender {
  send: (
    subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
    payload: string,
    options: { TTL: number; urgency: 'high'; topic?: string },
  ) => Promise<{ statusCode: number; retryAfterMs?: number | undefined }>;
}

/** A push service asked us to come back later (429 / 5xx): BullMQ retries after `retryAfterMs`. */
export class PushRetryError extends Error {
  override readonly name = 'PushRetryError';

  constructor(
    message: string,
    readonly retryAfterMs: number | undefined,
  ) {
    super(message);
  }
}

/** A notification older than an hour is noise (the booking list has the truth). */
export const PUSH_TTL_SECONDS = 3600;
/** Non-retryable 4xx answers in a row before a subscription is dropped. */
export const MAX_PUSH_FAILURES = 5;

const isRetryable = (status: number) => status === 429 || status >= 500;

/**
 * `notifications` queue (Phase 10 M4). `push-send` encrypts one small payload per device
 * (`web-push`, VAPID) and keeps the subscription table honest from the answers: 201 → healthy,
 * 404/410 → gone, 413 → our bug, 429/5xx → retry later, other 4xx → counted (5 → dropped).
 */
export function createPushProcessor(deps: {
  repository: PushRepository;
  sender: PushSender;
  clock: Clock;
}): JobProcessor {
  const { repository, sender, clock } = deps;

  async function payloadOf(job: PushSendPayload) {
    if (job.kind === 'test') return { payload: testPushPayload(), topic: undefined };
    if (job.kind === 'alert') {
      return job.alert === undefined
        ? null
        : { payload: alertPushPayload(job.alert), topic: undefined };
    }
    if (job.bookingId === undefined) return null;
    const booking = await repository.booking(job.bookingId);
    if (booking === null) return null;
    return {
      payload: bookingPushPayload(job.kind, booking, booking),
      topic: topicOf(job.bookingId),
    };
  }

  async function sendPush(job: Job, context: WorkerContext) {
    const data = job.data as PushSendPayload;
    const built = await payloadOf(data);
    if (built === null) return { status: 'no-booking' };
    const body = JSON.stringify(built.payload);
    const retries: number[] = [];
    let sent = 0;
    for (const subscription of await repository.subscriptions(data.userId)) {
      const { statusCode, retryAfterMs } = await sender.send(
        {
          endpoint: subscription.endpoint,
          keys: { p256dh: subscription.p256dh, auth: subscription.auth },
        },
        body,
        {
          TTL: PUSH_TTL_SECONDS,
          urgency: 'high',
          ...(built.topic === undefined ? {} : { topic: built.topic }),
        },
      );
      if (statusCode >= 200 && statusCode < 300) {
        sent += 1;
        await repository.markSuccess(subscription.id, clock.now());
      } else if (statusCode === 404 || statusCode === 410) {
        await repository.remove(subscription.id);
      } else if (statusCode === 413) {
        context.logger.error(
          { subscriptionId: subscription.id, bytes: body.length },
          'Push payload too large',
        );
      } else if (isRetryable(statusCode)) {
        retries.push(retryAfterMs ?? 0);
      } else if ((await repository.recordFailure(subscription.id)) >= MAX_PUSH_FAILURES) {
        await repository.remove(subscription.id);
      }
    }
    if (retries.length > 0) {
      // Devices already served get the same tag again on retry: the browser replaces, not stacks.
      throw new PushRetryError(
        'A push service asked to retry later',
        Math.max(...retries) || undefined,
      );
    }
    context.logger.info({ userId: data.userId, kind: data.kind, sent }, 'Push sent');
    return { sent };
  }

  return async (job: Job, context: WorkerContext) => {
    if (job.name === 'push-send') return sendPush(job, context);
    if (job.name === 'push-cleanup') return { removed: await repository.cleanup(clock.now()) };
    context.logger.warn({ jobName: job.name }, 'Unknown notifications job name received');
    return { status: 'unknown_job' };
  };
}
