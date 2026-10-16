import {
  enqueueDelivery,
  enqueueFollowUp,
  enqueueReminder,
  hasPendingDelivery,
  reminderJobExists,
  removeReminder,
} from '@scheduler/jobs';
import type { EmailQueueLike, RemindersQueueLike } from '@scheduler/jobs';

import type { EmailQueue, SendLockProbe } from './ports';
import type { ReminderQueue } from './reminders/reminder-scheduler';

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

/** ReminderQueue over the BullMQ `reminders` queue. */
export function createReminderQueue(queue: RemindersQueueLike): ReminderQueue {
  return {
    add: (jobId, data, delayMs) => enqueueReminder(queue, jobId, data, delayMs),
    addFollowUp: (jobId, data, delayMs) => enqueueFollowUp(queue, jobId, data, delayMs),
    remove: (jobId) => removeReminder(queue, jobId),
    exists: (jobId) => reminderJobExists(queue, jobId),
  };
}
