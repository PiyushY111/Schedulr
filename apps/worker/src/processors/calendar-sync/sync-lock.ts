import { randomUUID } from 'node:crypto';

/** The Redis calls the lock needs (ioredis `Redis` fits). */
export interface LockRedis {
  set(key: string, value: string, px: 'PX', ttlMs: number, nx: 'NX'): Promise<'OK' | null>;
  eval(script: string, numKeys: number, ...args: (string | number)[]): Promise<unknown>;
}

export interface SyncLease {
  /** Pushes the expiry out again; false once the lease was lost (expired, someone else holds it). */
  extend(): Promise<boolean>;
  release(): Promise<void>;
}

export interface SyncLock {
  /** Null while another sync of this calendar holds it. */
  acquire(calendarId: string): Promise<SyncLease | null>;
}

/** The lock expired (or was taken) mid-run: stop before storing anything final. Retryable. */
export class SyncLeaseLostError extends Error {
  override readonly name = 'SyncLeaseLostError';

  constructor() {
    super('Lost the calendar sync lock mid-run');
  }
}

/** Long enough for a full window import; extended after every page anyway. */
export const SYNC_LOCK_TTL_MS = 120_000;

export const syncLockKey = (calendarId: string) => `sync:lock:${calendarId}`;

/** Only the holder (same token) may delete or extend: never a lock taken after ours expired. */
const RELEASE = `if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end`;
const EXTEND = `if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('pexpire', KEYS[1], ARGV[2]) else return 0 end`;

/**
 * Phase 9 M2: one sync per calendar at a time (incremental, full import/resync, reconciliation),
 * so two runs never apply Google pages out of order or race on the sync token.
 */
export function createSyncLock(
  redis: LockRedis,
  { ttlMs = SYNC_LOCK_TTL_MS, token = randomUUID }: { ttlMs?: number; token?: () => string } = {},
): SyncLock {
  return {
    async acquire(calendarId) {
      const key = syncLockKey(calendarId);
      const value = token();
      if ((await redis.set(key, value, 'PX', ttlMs, 'NX')) !== 'OK') return null;
      return {
        extend: async () => Number(await redis.eval(EXTEND, 1, key, value, ttlMs)) === 1,
        release: async () => {
          await redis.eval(RELEASE, 1, key, value);
        },
      };
    },
  };
}
