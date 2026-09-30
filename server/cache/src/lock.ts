import { randomUUID } from 'node:crypto';

import type { Redis } from 'ioredis';

const RETRY_MS = 25;

/** Deletes the key only if we still own it (a lock that expired may belong to someone else). */
const RELEASE_SCRIPT = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("del", KEYS[1])
end
return 0`;

export class LockTimeoutError extends Error {
  constructor(key: string) {
    super(`Timed out waiting for lock ${key}`);
    this.name = 'LockTimeoutError';
  }
}

export interface RedisLock {
  /**
   * Runs `fn` while holding `key` (`SET NX PX ttlMs`). Waits for a holder to finish for up to
   * `ttlMs` (its lock expires by then at the latest), then gives up with `LockTimeoutError`.
   */
  withLock<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T>;
}

export interface RedisLockOptions {
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

type LockClient = Pick<Redis, 'set' | 'eval'>;

export function createRedisLock(redis: LockClient, options: RedisLockOptions = {}): RedisLock {
  const sleep =
    options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  // A monotonic-enough deadline for waiting only; no business logic reads this clock.
  const now = options.now ?? (() => performance.now());

  async function acquire(key: string, owner: string, ttlMs: number): Promise<void> {
    const deadline = now() + ttlMs;
    while ((await redis.set(key, owner, 'PX', ttlMs, 'NX')) !== 'OK') {
      if (now() >= deadline) throw new LockTimeoutError(key);
      await sleep(RETRY_MS);
    }
  }

  return {
    async withLock(key, ttlMs, fn) {
      const owner = randomUUID();
      await acquire(key, owner, ttlMs);
      try {
        return await fn();
      } finally {
        await redis.eval(RELEASE_SCRIPT, 1, key, owner);
      }
    },
  };
}
