import { toDbInstant } from '@scheduler/scheduling';
import type { PushDeviceView, PushPublicKeyView, PushSubscriptionInput } from '@scheduler/shared';

import { ConflictError, NotFoundError } from '../../lib/errors';

import type { PushDeviceRow, PushSubscriptionRepository } from './push.repository';

const USER_AGENT_MAX = 300;

export interface PushServiceDeps {
  repository: PushSubscriptionRepository;
  /** VAPID_PUBLIC_KEY; unset = browser notifications are off for this install. */
  publicKey: string | undefined;
  /** Queues a `push-send` of kind `test` for the user. */
  enqueueTest: (userId: string) => Promise<unknown>;
  /** Phase 8 limiter (a few per minute); throws 429. */
  testLimit: (userId: string) => Promise<void>;
}

const viewOf = (row: PushDeviceRow): PushDeviceView => ({
  id: row.id,
  endpoint: row.endpoint,
  userAgent: row.userAgent,
  lastSuccessAt: row.lastSuccessAt?.toISOString() ?? null,
  createdAt: row.createdAt.toISOString(),
});

/**
 * Phase 10 M4: the owner's browser subscriptions. The public key is served (not baked into the
 * web build) so a VAPID rotation needs no rebuild; sending happens in the worker.
 */
export function createPushService({
  repository,
  publicKey,
  enqueueTest,
  testLimit,
}: PushServiceDeps) {
  return {
    publicKey: (): PushPublicKeyView => ({ publicKey: publicKey ?? null }),

    async subscribe(
      userId: string,
      { endpoint, keys, expirationTime }: PushSubscriptionInput,
      userAgent: string | undefined,
    ): Promise<PushDeviceView> {
      const row = await repository.upsert({
        userId,
        endpoint,
        p256dh: keys.p256dh,
        auth: keys.auth,
        userAgent: userAgent?.slice(0, USER_AGENT_MAX) ?? null,
        expiresAt:
          expirationTime === undefined || expirationTime === null
            ? null
            : toDbInstant(expirationTime),
      });
      return viewOf(row);
    },

    /** Idempotent: an unknown endpoint is already unsubscribed. */
    async unsubscribe(userId: string, endpoint: string): Promise<void> {
      await repository.removeByEndpoint(userId, endpoint);
    },

    async removeDevice(userId: string, id: string): Promise<void> {
      if (!(await repository.removeById(userId, id))) throw new NotFoundError('Device not found');
    },

    devices: async (userId: string): Promise<PushDeviceView[]> =>
      (await repository.list(userId)).map(viewOf),

    async sendTest(userId: string): Promise<void> {
      if (publicKey === undefined) {
        throw new ConflictError('Browser notifications are not set up on this server');
      }
      if ((await repository.list(userId)).length === 0) {
        throw new ConflictError('Turn on browser notifications on this device first');
      }
      await testLimit(userId);
      await enqueueTest(userId);
    },
  };
}

export type PushService = ReturnType<typeof createPushService>;
