import type { Request, RequestHandler } from 'express';
import type { Redis } from 'ioredis';
import { RateLimiterMemory, RateLimiterRedis, RateLimiterRes } from 'rate-limiter-flexible';

import { RateLimitError } from '../lib/errors';
import { hashToken } from '../lib/tokens';

export type { RateLimiterRedis };

export interface RateLimitRule {
  keyPrefix: string;
  points: number;
  durationSec: number;
  /** Once the points are spent, block for this long instead of until the window ends. */
  blockDurationSec?: number;
}

const MINUTE = 60;
const HOUR = 60 * MINUTE;

/** Every Phase 2 limit, defined once; each milestone applies its own (see phase-2 M1 plan). */
export const RATE_LIMITS = {
  loginIp: { keyPrefix: 'login:ip', points: 20, durationSec: 15 * MINUTE },
  /** Failed logins per email: 5 → locked for 15 min (consumed on failure only). */
  loginEmail: {
    keyPrefix: 'login:email',
    points: 5,
    durationSec: 15 * MINUTE,
    blockDurationSec: 15 * MINUTE,
  },
  signupIp: { keyPrefix: 'signup:ip', points: 5, durationSec: HOUR },
  forgotEmail: { keyPrefix: 'forgot:email', points: 3, durationSec: HOUR },
  forgotIp: { keyPrefix: 'forgot:ip', points: 10, durationSec: HOUR },
  verifyResendUser: { keyPrefix: 'verify-resend:user', points: 3, durationSec: HOUR },
  usernameCheckIp: { keyPrefix: 'username-check:ip', points: 60, durationSec: MINUTE },
  avatarUser: { keyPrefix: 'avatar:user', points: 10, durationSec: HOUR },
  /** Google sign-in starts: each one stores a 10-minute state in Redis. */
  googleStartIp: { keyPrefix: 'google-start:ip', points: 20, durationSec: 15 * MINUTE },
  /** Emailed-token submissions (verify / reset): cheap to send, a reset costs an argon2 hash. */
  tokenIp: { keyPrefix: 'token:ip', points: 10, durationSec: 15 * MINUTE },
  /** Google Calendar connects (each stores a 10-minute state). */
  calendarConnectUser: { keyPrefix: 'calendar-connect:user', points: 10, durationSec: HOUR },
  /** "Refresh now": each enqueues an import per calendar. */
  calendarRefreshUser: { keyPrefix: 'calendar-refresh:user', points: 2, durationSec: MINUTE },
  /** Soft holds per IP: stops one visitor from holding a whole calendar. */
  holdIp: { keyPrefix: 'hold:ip', points: 20, durationSec: MINUTE },
  /** Booking attempts per IP (Phase 6 M4); Phase 8 adds bot protection. */
  bookingIp: { keyPrefix: 'booking:ip', points: 10, durationSec: 10 * MINUTE },
  /** Reminder unsubscribe links (Phase 7): views and one-click POSTs per IP. */
  unsubscribeIp: { keyPrefix: 'unsubscribe:ip', points: 30, durationSec: 10 * MINUTE },
} as const satisfies Record<string, RateLimitRule>;

const REDIS_KEY_PREFIX = 'rl';

/**
 * Redis-backed limiter. If Redis is not ready it falls back to a per-process in-memory limiter
 * (the Redis client's own `error` events are logged in deps.ts), so an outage never disables limits.
 */
export function createRateLimiter(redis: Redis, rule: RateLimitRule): RateLimiterRedis {
  const options = {
    points: rule.points,
    duration: rule.durationSec,
    ...(rule.blockDurationSec === undefined ? {} : { blockDuration: rule.blockDurationSec }),
  };
  return new RateLimiterRedis({
    ...options,
    storeClient: redis,
    keyPrefix: `${REDIS_KEY_PREFIX}:${rule.keyPrefix}`,
    rejectIfRedisNotReady: true,
    insuranceLimiter: new RateLimiterMemory(options),
  });
}

/** Rate-limit key for an email: hashed, so raw addresses never sit in Redis. */
export const emailKey = (email: string) => hashToken(email.trim().toLowerCase());

const retryAfterSeconds = (res: RateLimiterRes) => Math.max(1, Math.ceil(res.msBeforeNext / 1000));

/** Spends one point per request under `key(req)`; over the limit → 429 with `Retry-After`. */
export function rateLimit(
  limiter: RateLimiterRedis,
  key: (req: Request) => string,
): RequestHandler {
  return (req, res, next) => {
    limiter.consume(key(req)).then(
      () => {
        next();
      },
      (rejection: unknown) => {
        if (!(rejection instanceof RateLimiterRes)) {
          next(rejection);
          return;
        }
        res.setHeader('Retry-After', String(retryAfterSeconds(rejection)));
        next(new RateLimitError());
      },
    );
  };
}
