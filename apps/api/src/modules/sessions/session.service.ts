import type { ApiEnv } from '@scheduler/shared/env';

import { isAdminAccount } from '../../lib/admin';
import { ipPrefix } from '../../lib/ip';
import type { Logger } from '../../lib/logger';
import { generateToken, hashToken } from '../../lib/tokens';

import type { AuthContext } from './auth-context';
import type { CachedSession, SessionCache } from './session.cache';
import type {
  ActiveSession,
  LiveWindow,
  SessionRecord,
  SessionRepository,
} from './session.repository';

const DAY_MS = 86_400_000;
/**
 * lastSeenAt is written at most once per window per session, and that write doubles as a
 * liveness check against Postgres: a cache entry can never outlive its revocation by more.
 */
const TOUCH_WINDOW_SEC = 5 * 60;
/** Outlives any in-flight lookup that read the row just before it was revoked. */
const REVOCATION_TOMBSTONE_SEC = TOUCH_WINDOW_SEC;
const USER_AGENT_MAX_LENGTH = 512;
const TOKEN_FORMAT = /^[\w-]{43}$/;

export interface SessionMeta {
  userAgent?: string | undefined;
  ip?: string | undefined;
}

export interface SessionOptions {
  /** F01: a 2FA code was just entered (challenge or step-up): the session counts as stepped up. */
  stepUp?: boolean;
}

export interface CreatedSession {
  /** Raw cookie value. Never stored or logged; only its sha256 is persisted. */
  token: string;
  auth: AuthContext;
  expiresAt: Date;
}

export interface SessionServiceDeps {
  repository: SessionRepository;
  cache: SessionCache;
  env: Pick<ApiEnv, 'SESSION_IDLE_DAYS' | 'SESSION_ABSOLUTE_DAYS'>;
  logger: Logger;
  now?: () => Date;
  /** ADMIN_EMAILS, lower-cased. */
  adminEmails?: readonly string[];
}

/**
 * Postgres is the source of truth; Redis caches lookups (`sess:<hash>`, idle TTL). Cache read
 * failures fall back to the database; revocation deletes the cache entry before returning.
 */
export function createSessionService({
  repository,
  cache,
  env,
  logger,
  now = () => new Date(),
  adminEmails = [],
}: SessionServiceDeps) {
  const toAuth = ({
    id,
    userId,
    role,
    account,
    createdAt,
    stepUpAt,
  }: SessionRecord): AuthContext => ({
    sessionId: id,
    userId,
    role,
    isAdmin: isAdminAccount(account, adminEmails),
    authenticatedAt: createdAt.getTime(),
    twoFactorEnabled: account.twoFactorEnabled,
    stepUpAt: stepUpAt?.getTime() ?? null,
  });

  const idleSec = env.SESSION_IDLE_DAYS * 86_400;
  const liveWindow = (at: Date): LiveWindow => ({
    now: at,
    idleSince: new Date(at.getTime() - env.SESSION_IDLE_DAYS * DAY_MS),
  });
  /** Idle TTL, but never past the absolute expiry. */
  const cacheTtlSec = (expiresAt: Date, at: Date) =>
    Math.max(1, Math.min(idleSec, Math.floor((expiresAt.getTime() - at.getTime()) / 1000)));

  async function bestEffort<T>(action: string, run: () => Promise<T>): Promise<T | undefined> {
    try {
      return await run();
    } catch (error) {
      logger.warn({ err: error, action }, 'Session cache unavailable; using the database');
      return undefined;
    }
  }

  async function cacheSession(tokenHash: string, record: SessionRecord, at: Date) {
    const entry: CachedSession = { ...toAuth(record), expiresAt: record.expiresAt.toISOString() };
    await bestEffort('set', () => cache.set(tokenHash, entry, cacheTtlSec(record.expiresAt, at)));
  }

  /** False when the periodic check finds the session dead in Postgres. */
  async function touchThrottled(sessionId: string, at: Date): Promise<boolean> {
    // If Redis is down, write anyway: a missed lastSeenAt would idle-expire an active session.
    const claimed = await bestEffort('claimTouch', () =>
      cache.claimTouch(sessionId, TOUCH_WINDOW_SEC),
    );
    return claimed === false || (await repository.touch(sessionId, at));
  }

  async function fromCache(tokenHash: string, at: Date): Promise<AuthContext | undefined> {
    const cached = await bestEffort('get', () => cache.get(tokenHash));
    if (cached === undefined) return undefined;
    const expiresAt = new Date(cached.expiresAt);
    if (expiresAt <= at) {
      await bestEffort('del', () => cache.del(tokenHash));
      return undefined;
    }
    await bestEffort('refresh', () => cache.refresh(tokenHash, cacheTtlSec(expiresAt, at)));
    const { expiresAt: _expiresAt, ...auth } = cached;
    return auth;
  }

  /** Not best-effort: a revoke must not report success while a live cache entry remains. */
  async function dropFromCache(tokenHashes: readonly string[]) {
    await cache.revoke(tokenHashes, REVOCATION_TOMBSTONE_SEC);
  }

  async function createSession(
    userId: string,
    meta: SessionMeta,
    { stepUp = false }: SessionOptions = {},
  ): Promise<CreatedSession> {
    const at = now();
    const token = generateToken();
    const tokenHash = hashToken(token);
    const record = await repository.create({
      userId,
      tokenHash,
      userAgent: meta.userAgent?.slice(0, USER_AGENT_MAX_LENGTH) ?? null,
      ipPrefix: meta.ip === undefined ? null : (ipPrefix(meta.ip) ?? null),
      expiresAt: new Date(at.getTime() + env.SESSION_ABSOLUTE_DAYS * DAY_MS),
      stepUpAt: stepUp ? at : null,
    });
    await cacheSession(tokenHash, record, at);
    return { token, auth: toAuth(record), expiresAt: record.expiresAt };
  }

  return {
    createSession,

    /** The session behind a cookie value, or undefined if unknown, revoked, idle or expired. */
    async resolveSession(token: string): Promise<AuthContext | undefined> {
      if (!TOKEN_FORMAT.test(token)) return undefined;
      const at = now();
      const tokenHash = hashToken(token);

      const cached = await fromCache(tokenHash, at);
      if (cached !== undefined) {
        if (await touchThrottled(cached.sessionId, at)) return cached;
        await bestEffort('del', () => cache.del(tokenHash));
        return undefined;
      }

      const record = await repository.findActiveByTokenHash(tokenHash, liveWindow(at));
      if (record === null || !(await touchThrottled(record.id, at))) return undefined;
      await cacheSession(tokenHash, record, at);
      return toAuth(record);
    },

    async revokeSession(sessionId: string): Promise<void> {
      await dropFromCache(await repository.revoke(sessionId, now()));
    },

    /** Drops cache entries for sessions already revoked in Postgres (e.g. inside a transaction). */
    async forgetRevoked(tokenHashes: readonly string[]): Promise<void> {
      await dropFromCache(tokenHashes);
    },

    /** Password reset: every device is signed out before the new session is issued. */
    async revokeAllForUser(userId: string): Promise<void> {
      await dropFromCache(await repository.revokeAll(userId, now()));
    },

    /** "Log out other devices". Returns how many sessions were revoked. */
    async revokeAllExcept(userId: string, keepSessionId: string): Promise<number> {
      const revoked = await repository.revokeAllExcept(userId, keepSessionId, now());
      await dropFromCache(revoked);
      return revoked.length;
    },

    /** False when the session is unknown, already revoked, or not the user's. */
    async revokeOwned(userId: string, sessionId: string): Promise<boolean> {
      const revoked = await repository.revokeForUser(userId, sessionId, now());
      await dropFromCache(revoked);
      return revoked.length > 0;
    },

    /**
     * Session-fixation defence for login / signup / Google login: revoke whatever session the
     * browser already had, then issue a brand-new one.
     */
    async rotate(
      previousToken: string | undefined,
      userId: string,
      meta: SessionMeta,
      options?: SessionOptions,
    ) {
      if (previousToken !== undefined && TOKEN_FORMAT.test(previousToken)) {
        await dropFromCache(await repository.revokeByTokenHash(hashToken(previousToken), now()));
      }
      return createSession(userId, meta, options);
    },

    listActive: (userId: string): Promise<ActiveSession[]> =>
      repository.listActive(userId, liveWindow(now())),
  };
}

export type SessionService = ReturnType<typeof createSessionService>;
