import type { Database } from '../../lib/db';

import type { AuthRole } from './auth-context';

export interface SessionRecord {
  id: string;
  userId: string;
  role: AuthRole;
  /** What decides admin (session service, with ADMIN_EMAILS): the stored flag, email, verified. */
  account: { isAdmin: boolean; email: string; emailVerified: boolean; twoFactorEnabled: boolean };
  expiresAt: Date;
  createdAt: Date;
  /** F01: when a 2FA code was last entered for this session. */
  stepUpAt: Date | null;
}

export interface ActiveSession {
  id: string;
  userAgent: string | null;
  ipPrefix: string | null;
  createdAt: Date;
  lastSeenAt: Date;
}

export interface NewSession {
  userId: string;
  tokenHash: string;
  userAgent: string | null;
  ipPrefix: string | null;
  expiresAt: Date;
  /** F01: set when the session was born from a 2FA code (challenge or step-up). */
  stepUpAt?: Date | null;
}

/** A session is live while unrevoked, before its absolute expiry and seen within the idle window. */
export interface LiveWindow {
  now: Date;
  idleSince: Date;
}

export interface SessionRepository {
  create(session: NewSession): Promise<SessionRecord>;
  findActiveByTokenHash(tokenHash: string, window: LiveWindow): Promise<SessionRecord | null>;
  /** Records activity; false if the session is no longer live (revoked, expired or deleted). */
  touch(sessionId: string, at: Date): Promise<boolean>;
  /** Revokes and returns the token hashes that were live, so their cache entries can be dropped. */
  revoke(sessionId: string, at: Date): Promise<string[]>;
  revokeByTokenHash(tokenHash: string, at: Date): Promise<string[]>;
  revokeAllExcept(userId: string, keepSessionId: string, at: Date): Promise<string[]>;
  revokeAll(userId: string, at: Date): Promise<string[]>;
  /** Revokes `sessionId` only if it belongs to `userId`. */
  revokeForUser(userId: string, sessionId: string, at: Date): Promise<string[]>;
  listActive(userId: string, window: LiveWindow): Promise<ActiveSession[]>;
}

const liveWhere = ({ now, idleSince }: LiveWindow) => ({
  revokedAt: null,
  expiresAt: { gt: now },
  lastSeenAt: { gt: idleSince },
});

const withRole = {
  id: true,
  userId: true,
  expiresAt: true,
  createdAt: true,
  stepUpAt: true,
  user: {
    select: { role: true, isAdmin: true, email: true, emailVerifiedAt: true, totpEnabledAt: true },
  },
};

const toRecord = (row: {
  id: string;
  userId: string;
  expiresAt: Date;
  createdAt: Date;
  stepUpAt: Date | null;
  user: {
    role: AuthRole;
    isAdmin: boolean;
    email: string;
    emailVerifiedAt: Date | null;
    totpEnabledAt: Date | null;
  };
}) => ({
  id: row.id,
  userId: row.userId,
  role: row.user.role,
  account: {
    isAdmin: row.user.isAdmin,
    email: row.user.email,
    emailVerified: row.user.emailVerifiedAt !== null,
    twoFactorEnabled: row.user.totpEnabledAt !== null,
  },
  expiresAt: row.expiresAt,
  createdAt: row.createdAt,
  stepUpAt: row.stepUpAt,
});

export function createSessionRepository(prisma: Database): SessionRepository {
  const revokeWhere = async (where: object, at: Date) => {
    const rows = await prisma.session.updateManyAndReturn({
      where: { ...where, revokedAt: null },
      data: { revokedAt: at },
      select: { tokenHash: true },
    });
    return rows.map((row) => row.tokenHash);
  };

  return {
    async create(session) {
      return toRecord(await prisma.session.create({ data: session, select: withRole }));
    },
    async findActiveByTokenHash(tokenHash, window) {
      // Phase 13: a removed co-host's sessions are revoked, and never resolve even if one is missed.
      const row = await prisma.session.findFirst({
        where: { tokenHash, ...liveWhere(window), user: { deactivatedAt: null } },
        select: withRole,
      });
      return row === null ? null : toRecord(row);
    },
    async touch(sessionId, at) {
      const { count } = await prisma.session.updateMany({
        where: { id: sessionId, revokedAt: null, expiresAt: { gt: at } },
        data: { lastSeenAt: at },
      });
      return count > 0;
    },
    revoke: (sessionId, at) => revokeWhere({ id: sessionId }, at),
    revokeByTokenHash: (tokenHash, at) => revokeWhere({ tokenHash }, at),
    revokeAllExcept: (userId, keepSessionId, at) =>
      revokeWhere({ userId, id: { not: keepSessionId } }, at),
    revokeAll: (userId, at) => revokeWhere({ userId }, at),
    revokeForUser: (userId, sessionId, at) => revokeWhere({ userId, id: sessionId }, at),
    listActive: (userId, window) =>
      prisma.session.findMany({
        where: { userId, ...liveWhere(window) },
        select: { id: true, userAgent: true, ipPrefix: true, createdAt: true, lastSeenAt: true },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
  };
}
