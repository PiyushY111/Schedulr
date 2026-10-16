import { createHash } from 'node:crypto';

import type { Redis } from 'ioredis';

import type { BookingConfirmation } from '@scheduler/shared';

const LOCK_MS = 30_000;
const RESPONSE_TTL_SEC = 24 * 60 * 60;
const POLL_MS = 100;
const POLL_LIMIT_MS = 3_000;

/** JSON with sorted keys, so the same request always hashes the same. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export const requestHashOf = (value: unknown): string =>
  createHash('sha256').update(canonicalJson(value)).digest('hex');

const lockKey = (key: string) => `idem:lock:${key}`;
const responseKey = (key: string) => `idem:resp:${key}`;

type IdempotencyRedis = Pick<Redis, 'set' | 'get' | 'del'>;

/**
 * The Redis side of Idempotency-Key handling: a short lock so concurrent retries of one request
 * wait instead of racing, and the 201 body (with its one-time links) kept for replays.
 */
export function createIdempotencyStore(
  redis: IdempotencyRedis,
  sleep = (ms: number) => new Promise((r) => setTimeout(r, ms)),
) {
  return {
    acquire: async (key: string) =>
      (await redis.set(lockKey(key), '1', 'PX', LOCK_MS, 'NX')) === 'OK',
    release: async (key: string) => {
      await redis.del(lockKey(key));
    },
    remember: async (key: string, response: BookingConfirmation) => {
      await redis.set(responseKey(key), JSON.stringify(response), 'EX', RESPONSE_TTL_SEC);
    },
    recall: async (key: string): Promise<BookingConfirmation | null> => {
      const raw = await redis.get(responseKey(key));
      return raw === null ? null : (JSON.parse(raw) as BookingConfirmation);
    },
    /** Waits (≤ 3 s) for a concurrent request with the same key to finish. */
    async waitFor<T>(find: () => Promise<T | null>): Promise<T | null> {
      for (let waited = 0; waited < POLL_LIMIT_MS; waited += POLL_MS) {
        await sleep(POLL_MS);
        const found = await find();
        if (found !== null) return found;
      }
      return null;
    },
  };
}

export type IdempotencyStore = ReturnType<typeof createIdempotencyStore>;
