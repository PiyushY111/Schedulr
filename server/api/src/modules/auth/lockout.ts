import type { Redis } from 'ioredis';
import { RateLimiterMemory, RateLimiterRedis } from 'rate-limiter-flexible';

const FIFTEEN_MINUTES_SEC = 15 * 60;

/** Failed logins per email: 5 → locked for 15 min. Request limits live in lib/rate-limit. */
const rule = {
  keyPrefix: 'rl:login:email',
  points: 5,
  durationSec: FIFTEEN_MINUTES_SEC,
  blockDurationSec: FIFTEEN_MINUTES_SEC,
} as const;

/**
 * Its own counter (penalty / block / delete), so it keeps rate-limiter-flexible. If Redis is not
 * ready it falls back to a per-process memory counter, so an outage never disables the lockout.
 */
function createLockoutLimiter(redis: Redis): RateLimiterRedis {
  const options = {
    points: rule.points,
    duration: rule.durationSec,
    blockDuration: rule.blockDurationSec,
  };
  return new RateLimiterRedis({
    ...options,
    storeClient: redis,
    keyPrefix: rule.keyPrefix,
    rejectIfRedisNotReady: true,
    insuranceLimiter: new RateLimiterMemory(options),
  });
}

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
  const limiter = createLockoutLimiter(redis);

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
