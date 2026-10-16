import type { ThrottleGroup, ThrottleRates } from './groups';
import { rateFor } from './groups';

interface ThrottleRedis {
  eval(script: string, keys: number, ...args: (string | number)[]): Promise<unknown>;
}

const MINUTE_MS = 60_000;

/**
 * Token bucket (atomic in Lua): capacity = the per-minute rate, refilled continuously. Returns
 * 0 when a token was taken, otherwise the milliseconds until one is available.
 */
const TAKE = `
local capacity = tonumber(ARGV[1])
local refill_per_ms = capacity / 60000
local now = tonumber(ARGV[2])
local state = redis.call("hmget", KEYS[1], "tokens", "at")
local tokens = tonumber(state[1]) or capacity
local at = tonumber(state[2]) or now
tokens = math.min(capacity, tokens + (now - at) * refill_per_ms)
local wait = 0
if tokens >= 1 then
  tokens = tokens - 1
else
  wait = math.ceil((1 - tokens) / refill_per_ms)
end
redis.call("hset", KEYS[1], "tokens", tokens, "at", now)
redis.call("pexpire", KEYS[1], 120000)
return wait`;

export function createDomainThrottle(deps: {
  redis: ThrottleRedis;
  rates: ThrottleRates;
  now: () => number;
}) {
  return {
    /** 0 = go; otherwise wait this many ms (the attempt is not counted). */
    async take(group: ThrottleGroup): Promise<number> {
      const wait = await deps.redis.eval(
        TAKE,
        1,
        `throttle:${group}`,
        rateFor(group, deps.rates),
        deps.now(),
      );
      return Number(wait);
    },
  };
}

export type DomainThrottle = ReturnType<typeof createDomainThrottle>;
export { MINUTE_MS as THROTTLE_WINDOW_MS };
