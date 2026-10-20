import type { Redis } from 'ioredis';
import { z } from 'zod';

import type { AuthContext } from './auth-context';

/** `sess:<sha256(cookie)>`: only token hashes ever reach Redis. */
export const SESSION_KEY_PREFIX = 'sess:';
const TOUCH_KEY_PREFIX = 'sess-touch:';
const REVOKED_KEY_PREFIX = 'sess-revoked:';

/** SET key only while no revocation tombstone exists, atomically (closes the lookup/revoke race). */
const SET_UNLESS_REVOKED = `
if redis.call('EXISTS', KEYS[2]) == 1 then return 0 end
redis.call('SET', KEYS[1], ARGV[1], 'EX', ARGV[2])
return 1`;

const cachedSessionSchema = z.object({
  sessionId: z.string(),
  userId: z.string(),
  role: z.enum(['OWNER', 'CO_HOST']),
  // Entries cached before multi-user lack it: they fail to parse and are re-read from Postgres.
  isAdmin: z.boolean(),
  // Entries cached before Phase 8 lack it: they fail to parse and are re-read from Postgres.
  authenticatedAt: z.number().int(),
  // F01: entries cached before 2FA lack these: they fail to parse and are re-read from Postgres.
  twoFactorEnabled: z.boolean(),
  stepUpAt: z.number().int().nullable(),
  expiresAt: z.iso.datetime(),
});

export type CachedSession = AuthContext & { expiresAt: string };

export interface SessionCache {
  get(tokenHash: string): Promise<CachedSession | undefined>;
  /** No-op if the session was revoked recently (see `revoke`). */
  set(tokenHash: string, session: CachedSession, ttlSec: number): Promise<void>;
  /** Extends the idle TTL of an existing entry. */
  refresh(tokenHash: string, ttlSec: number): Promise<void>;
  del(tokenHash: string): Promise<void>;
  /**
   * Deletes the entries and leaves a tombstone for `tombstoneTtlSec`, so a lookup that read the
   * row just before revocation cannot cache it again.
   */
  revoke(tokenHashes: readonly string[], tombstoneTtlSec: number): Promise<void>;
  /** True for the first caller in each `windowSec` window (SET NX EX): throttles lastSeenAt writes. */
  claimTouch(sessionId: string, windowSec: number): Promise<boolean>;
}

export function createSessionCache(redis: Redis): SessionCache {
  const key = (tokenHash: string) => `${SESSION_KEY_PREFIX}${tokenHash}`;
  const tombstone = (tokenHash: string) => `${REVOKED_KEY_PREFIX}${tokenHash}`;

  return {
    async get(tokenHash) {
      const raw = await redis.get(key(tokenHash));
      if (raw === null) return undefined;
      let json: unknown;
      try {
        json = JSON.parse(raw);
      } catch {
        return undefined;
      }
      const parsed = cachedSessionSchema.safeParse(json);
      return parsed.success ? parsed.data : undefined;
    },
    async set(tokenHash, session, ttlSec) {
      await redis.eval(
        SET_UNLESS_REVOKED,
        2,
        key(tokenHash),
        tombstone(tokenHash),
        JSON.stringify(session),
        ttlSec,
      );
    },
    async refresh(tokenHash, ttlSec) {
      await redis.expire(key(tokenHash), ttlSec);
    },
    async del(tokenHash) {
      await redis.del(key(tokenHash));
    },
    async revoke(tokenHashes, tombstoneTtlSec) {
      if (tokenHashes.length === 0) return;
      const pipeline = redis.multi();
      for (const tokenHash of tokenHashes) {
        pipeline.set(tombstone(tokenHash), '1', 'EX', tombstoneTtlSec).del(key(tokenHash));
      }
      await pipeline.exec();
    },
    async claimTouch(sessionId, windowSec) {
      return (
        (await redis.set(`${TOUCH_KEY_PREFIX}${sessionId}`, '1', 'EX', windowSec, 'NX')) === 'OK'
      );
    },
  };
}
