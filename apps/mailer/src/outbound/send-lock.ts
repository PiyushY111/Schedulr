import { randomUUID } from 'node:crypto';

import { sendLockKey } from '@scheduler/email-engine';

interface LockRedis {
  set(key: string, value: string, px: 'PX', ttl: number, nx: 'NX'): Promise<'OK' | null>;
  eval(script: string, keys: number, ...args: (string | number)[]): Promise<unknown>;
}

export const LOCK_TTL_MS = 120_000;
export const LOCK_EXTEND_EVERY_MS = 30_000;

/** Compare-and-delete: never release a lock that expired and now belongs to someone else. */
const RELEASE = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("del", KEYS[1])
end
return 0`;

/** Compare-and-extend, for long DATA phases. */
const EXTEND = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("pexpire", KEYS[1], ARGV[2])
end
return 0`;

export interface HeldLock {
  /** Stops the keep-alive and deletes the key if still ours. */
  release(): Promise<void>;
}

/**
 * The per-message send lock (`email:send-lock:<id>`, 2 min, extended every 30 s while held).
 * With the state machine's compare-and-set it means duplicate jobs, stalled-job re-runs and
 * sweeper races never send one message twice at the same time.
 */
export function createSendLock(redis: LockRedis, workerId: string) {
  return {
    async acquire(messageId: string): Promise<HeldLock | null> {
      const key = sendLockKey(messageId);
      const token = `${workerId}:${randomUUID()}`;
      if ((await redis.set(key, token, 'PX', LOCK_TTL_MS, 'NX')) !== 'OK') return null;
      const keepAlive = setInterval(() => {
        void redis.eval(EXTEND, 1, key, token, LOCK_TTL_MS).catch(() => undefined);
      }, LOCK_EXTEND_EVERY_MS);
      keepAlive.unref();
      return {
        async release() {
          clearInterval(keepAlive);
          await redis.eval(RELEASE, 1, key, token);
        },
      };
    },
  };
}

export type SendLock = ReturnType<typeof createSendLock>;
