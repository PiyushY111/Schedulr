import { enqueueDelivery, hasPendingDelivery } from '@scheduler/jobs';
import type { EmailQueueLike } from '@scheduler/jobs';

import type { EmailQueue, SendLockProbe } from './ports';

/** EmailQueue over the BullMQ `email` queue (job id `deliver_<messageId>`). */
export function createEmailQueue(queue: EmailQueueLike): EmailQueue {
  return {
    enqueueDeliver: (messageId, options) => enqueueDelivery(queue, messageId, options),
    hasPendingDelivery: (messageId) => hasPendingDelivery(queue, messageId),
  };
}

/** Redis key of the per-message send lock (taken by the outbound mailer, M4). */
export const sendLockKey = (messageId: string): string => `email:send-lock:${messageId}`;

/** SendLockProbe over Redis: the lock is held while its key exists. */
export function createSendLockProbe(redis: {
  exists(key: string): Promise<number>;
}): SendLockProbe {
  return { isHeld: async (messageId) => (await redis.exists(sendLockKey(messageId))) > 0 };
}
