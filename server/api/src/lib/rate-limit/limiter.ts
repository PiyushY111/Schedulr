import { createHash, randomUUID } from 'node:crypto';

import type { Redis } from 'ioredis';

import { SLIDING_WINDOW_LUA } from './sliding-window';

/** What happens when Redis cannot answer (Phase 8 decision D5). */
export type RedisFailureMode = 'open' | 'closed';

export interface RateLimitPolicy {
  /** Stable name: part of the Redis key and of the `RateLimit-Policy` header. */
  name: string;
  limit: number;
  windowMs: number;
  /** `closed` for auth and booking writes (503), `open` for read-only public GETs. */
  onRedisError: RedisFailureMode;
}

export interface ConsumeResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  /** Milliseconds until the oldest counted request leaves the window. */
  resetMs: number;
}

export interface RateLimiter {
  /** Counts one request for `identifier` under `policy`; refuses once the window is full. */
  consume(policy: RateLimitPolicy, identifier: string): Promise<ConsumeResult>;
}

/** Redis did not answer; the caller applies the policy's `onRedisError`. */
export class RedisUnavailableError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'RedisUnavailableError';
  }
}

const COMMAND = 'rlSlidingWindow';
/** A stalled Redis counts as down: the policy's onRedisError decides, the request never hangs. */
const COMMAND_TIMEOUT_MS = 500;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`Redis did not answer within ${String(ms)} ms`));
    }, ms);
  });
  return Promise.race([promise, timeout]).finally(() => {
    clearTimeout(timer);
  });
}
const KEY_PREFIX = 'rl';

type SlidingWindowCommand = (
  key: string,
  now: number,
  windowMs: number,
  limit: number,
  member: string,
) => Promise<[number, number, number]>;

/** Identifiers (IPs, emails, token hashes) are hashed so Redis never holds them raw. */
export const limiterKey = (policy: string, identifier: string): string =>
  `${KEY_PREFIX}:${policy}:${createHash('sha256').update(identifier).digest('hex')}`;

/** `defineCommand` once per client, lazily: EVALSHA with an automatic EVAL fallback. */
function slidingWindowOf(redis: Redis): SlidingWindowCommand {
  const client = redis as Redis & { [COMMAND]?: SlidingWindowCommand };
  if (typeof client[COMMAND] !== 'function') {
    redis.defineCommand(COMMAND, { numberOfKeys: 1, lua: SLIDING_WINDOW_LUA });
  }
  const command = client[COMMAND];
  if (command === undefined) throw new Error('Sliding-window command was not defined');
  return command.bind(client);
}

/**
 * Redis-backed sliding-window limiter shared by every API instance. Does not wait for a
 * reconnect: if the client is not ready it fails at once with {@link RedisUnavailableError}.
 */
export function createLimiter(redis: Redis, now: () => number): RateLimiter {
  return {
    async consume(policy, identifier) {
      if (redis.status !== 'ready') {
        throw new RedisUnavailableError(`Redis is ${redis.status}`);
      }
      try {
        const [allowed, remaining, resetMs] = await withTimeout(
          slidingWindowOf(redis)(
            limiterKey(policy.name, identifier),
            now(),
            policy.windowMs,
            policy.limit,
            randomUUID(),
          ),
          COMMAND_TIMEOUT_MS,
        );
        return {
          allowed: allowed === 1,
          limit: policy.limit,
          remaining: Math.max(0, remaining),
          resetMs: Math.max(0, resetMs),
        };
      } catch (error) {
        throw new RedisUnavailableError('Rate limit check failed', { cause: error });
      }
    },
  };
}
