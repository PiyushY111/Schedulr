import { warmupCounterKey } from '@scheduler/email-engine';

interface CounterRedis {
  incr(key: string): Promise<number>;
  decr(key: string): Promise<number>;
  pexpire(key: string, ms: number): Promise<number>;
}

const TWO_DAYS_MS = 2 * 86_400_000;

/**
 * Admitted sends today per domain and provider group (`warmup:<domain>:<group>:<YYYY-MM-DD>`,
 * kept 48 h; the API reads the same keys for the Email domain page).
 */
export function createWarmupCounter(redis: CounterRedis) {
  return {
    /** Takes a slot; returns how many were taken before it today. */
    async take(domain: string, group: string, now: number): Promise<number> {
      const key = warmupCounterKey(domain, group, now);
      const count = await redis.incr(key);
      if (count === 1) await redis.pexpire(key, TWO_DAYS_MS);
      return count - 1;
    },
    /** A deferred message returns its slot. */
    async giveBack(domain: string, group: string, now: number): Promise<void> {
      await redis.decr(warmupCounterKey(domain, group, now));
    },
  };
}

export type WarmupCounter = ReturnType<typeof createWarmupCounter>;
