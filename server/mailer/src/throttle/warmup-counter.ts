import { utcDay } from './warmup';

interface CounterRedis {
  incr(key: string): Promise<number>;
  pexpire(key: string, ms: number): Promise<number>;
}

const TWO_DAYS_MS = 2 * 86_400_000;

/** Sends today for a domain (`warmup:<domain>:<YYYY-MM-DD>`, kept 48 h). */
export function createWarmupCounter(redis: CounterRedis) {
  return {
    async increment(domain: string, now: number): Promise<number> {
      const key = `warmup:${domain}:${utcDay(now)}`;
      const count = await redis.incr(key);
      if (count === 1) await redis.pexpire(key, TWO_DAYS_MS);
      return count;
    },
  };
}

export type WarmupCounter = ReturnType<typeof createWarmupCounter>;
