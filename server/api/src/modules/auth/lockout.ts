import type { Redis } from 'ioredis';

import { createRateLimiter, RATE_LIMITS } from '../../middleware/rate-limit';

const rule = RATE_LIMITS.loginEmail;

export interface Lockout {
  /**
   * Claims one attempt for `key` before the password is checked. Returns 0 when the attempt may
   * go ahead, otherwise the seconds until the lock ends. Claiming first (an atomic increment)
   * means concurrent guesses cannot all slip past the check.
   */
  reserve(key: string): Promise<number>;
  /** After a failed attempt: the 5th failure locks the key for 15 minutes. */
  recordFailure(key: string): Promise<void>;
  /** After a successful login. */
  reset(key: string): Promise<void>;
}

/** Failed-login counter per email hash (decision D8: Redis, not DB columns). */
export function createLockout(redis: Redis): Lockout {
  const limiter = createRateLimiter(redis, rule);

  return {
    async reserve(key) {
      const state = await limiter.penalty(key);
      if (state.consumedPoints <= rule.points) return 0;
      return Math.max(1, Math.ceil(state.msBeforeNext / 1000));
    },
    async recordFailure(key) {
      const state = await limiter.get(key);
      if (state !== null && state.consumedPoints >= rule.points) {
        await limiter.block(key, rule.blockDurationSec);
      }
    },
    async reset(key) {
      await limiter.delete(key);
    },
  };
}
