import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject, vi } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';
import { createOwner, flushTestRedis, truncateAll } from '@scheduler/testing';

import { silentLogger, testEnv } from '../../../__tests__/helpers';
import { generateToken, hashToken } from '../../../lib/tokens';
import { createSessionCache, SESSION_KEY_PREFIX } from '../session.cache';
import type { SessionCache } from '../session.cache';
import { createSessionRepository } from '../session.repository';
import type { SessionRepository } from '../session.repository';
import { createSessionService } from '../session.service';

const DAY_MS = 86_400_000;
const env = testEnv({ SESSION_IDLE_DAYS: '14', SESSION_ABSOLUTE_DAYS: '30' });
const meta = { userAgent: 'vitest', ip: '203.0.113.7' };

let prisma: PrismaClient;
let redis: Redis;
let userId: string;

function build(
  overrides: {
    repository?: SessionRepository;
    cache?: SessionCache;
    adminEmails?: readonly string[];
  } = {},
) {
  return createSessionService({
    repository: overrides.repository ?? createSessionRepository(prisma),
    cache: overrides.cache ?? createSessionCache(redis),
    env,
    logger: silentLogger,
    adminEmails: overrides.adminEmails ?? [],
  });
}

beforeAll(() => {
  prisma = createPrismaClient({ url: inject('databaseUrl') });
  redis = new Redis(inject('redisUrl'));
});

afterAll(async () => {
  await prisma.$disconnect();
  await redis.quit();
});

beforeEach(async () => {
  await truncateAll(prisma);
  await flushTestRedis(redis);
  ({
    user: { id: userId },
  } = await createOwner(prisma));
});

describe('createSession', () => {
  it('stores only the token hash, a /24 IP prefix and a 30-day absolute expiry', async () => {
    // Act
    const { token, auth } = await build().createSession(userId, meta);

    // Assert
    const row = await prisma.session.findUniqueOrThrow({ where: { id: auth.sessionId } });
    expect(row.tokenHash).toBe(hashToken(token));
    expect(row.tokenHash).not.toBe(token);
    expect(row.ipPrefix).toBe('203.0.113.0/24');
    expect(row.userAgent).toBe('vitest');
    expect(row.expiresAt.getTime() - row.createdAt.getTime()).toBeCloseTo(30 * DAY_MS, -4);
  });

  it('caches sess:<hash> with the idle TTL, never the raw token', async () => {
    const { token } = await build().createSession(userId, meta);

    const keys = await redis.keys(`${SESSION_KEY_PREFIX}*`);
    expect(keys).toEqual([`${SESSION_KEY_PREFIX}${hashToken(token)}`]);
    expect(await redis.ttl(keys[0] ?? '')).toBeGreaterThan(13 * 86_400);
    expect(JSON.stringify(await redis.get(keys[0] ?? ''))).not.toContain(token);
  });

  it('truncates a long user agent to fit the column', async () => {
    const { auth } = await build().createSession(userId, { userAgent: 'x'.repeat(2_000) });

    const row = await prisma.session.findUniqueOrThrow({ where: { id: auth.sessionId } });
    expect(row.userAgent).toHaveLength(512);
    expect(row.ipPrefix).toBeNull();
  });

  it('stores no IP prefix when the address cannot be parsed', async () => {
    const { auth } = await build().createSession(userId, { ip: 'unknown' });

    const row = await prisma.session.findUniqueOrThrow({ where: { id: auth.sessionId } });
    expect(row.ipPrefix).toBeNull();
  });
});

describe('resolveSession', () => {
  it('returns the same user and session it created', async () => {
    const sessions = build();
    const { token, auth } = await sessions.createSession(userId, meta);

    expect(await sessions.resolveSession(token)).toEqual({
      userId,
      sessionId: auth.sessionId,
      role: 'OWNER',
      isAdmin: false,
      authenticatedAt: auth.authenticatedAt,
      twoFactorEnabled: false,
      stepUpAt: null,
    });
  });

  it('F01: marks a session born from a 2FA code as stepped up', async () => {
    const sessions = build();
    const { token, auth } = await sessions.createSession(userId, meta, { stepUp: true });

    // The app stamps stepUpAt; Postgres stamps createdAt: the same moment, give or take.
    expect(Math.abs((auth.stepUpAt ?? 0) - auth.authenticatedAt)).toBeLessThan(5_000);
    await flushTestRedis(redis);
    expect((await sessions.resolveSession(token))?.stepUpAt).toBe(auth.stepUpAt);
  });

  it('falls back to the database when Redis was flushed, and re-caches', async () => {
    const sessions = build();
    const { token, auth } = await sessions.createSession(userId, meta);
    await flushTestRedis(redis);

    expect((await sessions.resolveSession(token))?.sessionId).toBe(auth.sessionId);
    expect(await redis.exists(`${SESSION_KEY_PREFIX}${hashToken(token)}`)).toBe(1);
  });

  it('falls back to the database when Redis errors', async () => {
    const { token, auth } = await build().createSession(userId, meta);
    const failing: SessionCache = {
      get: () => Promise.reject(new Error('redis down')),
      set: () => Promise.reject(new Error('redis down')),
      refresh: () => Promise.reject(new Error('redis down')),
      del: () => Promise.reject(new Error('redis down')),
      revoke: () => Promise.reject(new Error('redis down')),
      claimTouch: () => Promise.reject(new Error('redis down')),
    };

    expect((await build({ cache: failing }).resolveSession(token))?.sessionId).toBe(auth.sessionId);
  });

  it.each(['', 'garbage', generateToken()])('returns undefined for unknown token %j', async (t) => {
    expect(await build().resolveSession(t)).toBeUndefined();
  });

  it.each(['{"not":"a session"}', 'not json'])(
    'ignores a corrupt cache entry %j and reads the database',
    async (corrupt) => {
      const sessions = build();
      const { token, auth } = await sessions.createSession(userId, meta);
      await redis.set(`${SESSION_KEY_PREFIX}${hashToken(token)}`, corrupt);

      expect((await sessions.resolveSession(token))?.sessionId).toBe(auth.sessionId);
    },
  );

  describe.each([
    ['cached', false],
    ['not cached', true],
  ])('when %s', (_label, flushFirst) => {
    it('returns undefined for a revoked session', async () => {
      const sessions = build();
      const { token, auth } = await sessions.createSession(userId, meta);
      await sessions.revokeSession(auth.sessionId);
      if (flushFirst) await flushTestRedis(redis);

      expect(await sessions.resolveSession(token)).toBeUndefined();
    });

    it('enforces the absolute expiry even while the session is active', async () => {
      const sessions = build();
      const { token, auth } = await sessions.createSession(userId, meta);
      const past = new Date(Date.now() - 1_000);
      await prisma.session.update({ where: { id: auth.sessionId }, data: { expiresAt: past } });
      if (flushFirst) await flushTestRedis(redis);
      else {
        const key = `${SESSION_KEY_PREFIX}${hashToken(token)}`;
        const cached = JSON.parse((await redis.get(key)) ?? '{}') as Record<string, unknown>;
        await redis.set(key, JSON.stringify({ ...cached, expiresAt: past.toISOString() }));
      }

      expect(await sessions.resolveSession(token)).toBeUndefined();
    });
  });

  it('returns undefined once idle longer than SESSION_IDLE_DAYS (cache expired)', async () => {
    const sessions = build();
    const { token, auth } = await sessions.createSession(userId, meta);
    await prisma.session.update({
      where: { id: auth.sessionId },
      data: { lastSeenAt: new Date(Date.now() - 15 * DAY_MS) },
    });
    await flushTestRedis(redis); // the idle TTL would have evicted it

    expect(await sessions.resolveSession(token)).toBeUndefined();
  });

  it('writes lastSeenAt at most once per 5 minutes across 10 requests', async () => {
    // Arrange
    const repository = createSessionRepository(prisma);
    const touch = vi.spyOn(repository, 'touch');
    const sessions = build({ repository });
    const { token } = await sessions.createSession(userId, meta);

    // Act
    for (let i = 0; i < 10; i += 1) await sessions.resolveSession(token);

    // Assert
    expect(touch).toHaveBeenCalledTimes(1);
  });
});

describe('revocation', () => {
  it('deletes the Redis key before returning', async () => {
    const sessions = build();
    const { token, auth } = await sessions.createSession(userId, meta);

    await sessions.revokeSession(auth.sessionId);

    expect(await redis.exists(`${SESSION_KEY_PREFIX}${hashToken(token)}`)).toBe(0);
    const row = await prisma.session.findUniqueOrThrow({ where: { id: auth.sessionId } });
    expect(row.revokedAt).not.toBeNull();
  });

  it('is idempotent', async () => {
    const sessions = build();
    const { auth } = await sessions.createSession(userId, meta);

    await sessions.revokeSession(auth.sessionId);
    await expect(sessions.revokeSession(auth.sessionId)).resolves.toBeUndefined();
  });

  it('revokeAllExcept keeps only the given session', async () => {
    const sessions = build();
    const keep = await sessions.createSession(userId, meta);
    const other1 = await sessions.createSession(userId, meta);
    const other2 = await sessions.createSession(userId, meta);

    await sessions.revokeAllExcept(userId, keep.auth.sessionId);

    expect(await sessions.resolveSession(keep.token)).toBeDefined();
    expect(await sessions.resolveSession(other1.token)).toBeUndefined();
    expect(await sessions.resolveSession(other2.token)).toBeUndefined();
  });

  it('revokeAllExcept with no other sessions is a no-op', async () => {
    const sessions = build();
    const only = await sessions.createSession(userId, meta);

    await sessions.revokeAllExcept(userId, only.auth.sessionId);

    expect(await sessions.resolveSession(only.token)).toBeDefined();
  });

  it('listActive returns only live sessions', async () => {
    const sessions = build();
    const first = await sessions.createSession(userId, meta);
    const second = await sessions.createSession(userId, meta);
    const revoked = await sessions.createSession(userId, meta);
    await sessions.revokeSession(revoked.auth.sessionId);

    const active = await sessions.listActive(userId);

    expect(active.map((session) => session.id).sort()).toEqual(
      [first.auth.sessionId, second.auth.sessionId].sort(),
    );
  });
});

describe('revocation hardening', () => {
  it('does not re-cache a session revoked while a lookup was in flight', async () => {
    // Arrange: a lookup read the live row from Postgres, then the session is revoked…
    const sessions = build();
    const { token, auth } = await sessions.createSession(userId, meta);
    const tokenHash = hashToken(token);
    await sessions.revokeSession(auth.sessionId);

    // Act: …and only now does the in-flight lookup try to cache what it read.
    const cache = createSessionCache(redis);
    await cache.set(
      tokenHash,
      { ...auth, expiresAt: new Date(Date.now() + DAY_MS).toISOString() },
      3_600,
    );

    // Assert
    expect(await redis.exists(`${SESSION_KEY_PREFIX}${tokenHash}`)).toBe(0);
    expect(await sessions.resolveSession(token)).toBeUndefined();
  });

  it('rejects a stale cache entry at the next liveness check, and drops it', async () => {
    // Arrange: revoked in Postgres only (e.g. the Redis delete failed)
    const sessions = build();
    const { token, auth } = await sessions.createSession(userId, meta);
    await prisma.session.update({ where: { id: auth.sessionId }, data: { revokedAt: new Date() } });
    await redis.del(`sess-touch:${auth.sessionId}`); // the 5-minute window has passed

    // Act
    const resolved = await sessions.resolveSession(token);

    // Assert
    expect(resolved).toBeUndefined();
    expect(await redis.exists(`${SESSION_KEY_PREFIX}${hashToken(token)}`)).toBe(0);
  });

  it('returns undefined (not a 500) when the row was purged under a cached entry', async () => {
    const sessions = build();
    const { token, auth } = await sessions.createSession(userId, meta);
    await prisma.session.delete({ where: { id: auth.sessionId } });

    expect(await sessions.resolveSession(token)).toBeUndefined();
  });
});

describe('rotate (session fixation)', () => {
  it('revokes the pre-existing session and issues a new one', async () => {
    const sessions = build();
    const before = await sessions.createSession(userId, meta);

    const after = await sessions.rotate(before.token, userId, meta);

    expect(after.auth.sessionId).not.toBe(before.auth.sessionId);
    expect(await sessions.resolveSession(before.token)).toBeUndefined();
    expect(await sessions.resolveSession(after.token)).toBeDefined();
  });

  it('works without a previous session', async () => {
    const after = await build().rotate(undefined, userId, meta);

    expect(after.token).toHaveLength(43);
  });
});

describe('admin (multi-user)', () => {
  const ADMIN = 'ops@example.com';

  it('is an admin for a verified ADMIN_EMAILS address, from the database and the cache', async () => {
    const { user } = await createOwner(prisma, { email: ADMIN, emailVerifiedAt: new Date() });
    const sessions = build({ adminEmails: [ADMIN] });
    const { token, auth } = await sessions.createSession(user.id, meta);

    expect(auth.isAdmin).toBe(true);
    expect((await sessions.resolveSession(token))?.isAdmin).toBe(true);
    await flushTestRedis(redis);
    expect((await sessions.resolveSession(token))?.isAdmin).toBe(true);
  });

  it('is not an admin until that email is verified (no first-sign-up takeover)', async () => {
    const { user } = await createOwner(prisma, { email: ADMIN, emailVerifiedAt: null });

    const { auth } = await build({ adminEmails: [ADMIN] }).createSession(user.id, meta);

    expect(auth.isAdmin).toBe(false);
  });

  it('keeps operators flagged in the database (accounts from before multi-user)', async () => {
    const { user } = await createOwner(prisma, { isAdmin: true });

    const { auth } = await build().createSession(user.id, meta);

    expect(auth.isAdmin).toBe(true);
  });
});
