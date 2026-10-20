/** Mirrors the Prisma `UserRole` enum; declared here so middleware types need no @scheduler/db import. */
export type AuthRole = 'OWNER' | 'CO_HOST';

/** Attached to `req.auth` by middleware/session.ts when the request carries a valid session. */
export interface AuthContext {
  userId: string;
  sessionId: string;
  role: AuthRole;
  /** Multi-user: the operator (stored flag, or a verified ADMIN_EMAILS address). */
  isAdmin: boolean;
  /**
   * When the owner last proved identity (epoch ms). Every session is born from a login, signup,
   * Google sign-in, reset or re-auth (all rotate), so it is the session's creation time.
   */
  authenticatedAt: number;
  /** F01: the account has two-factor sign-in on (sensitive changes then need a code). */
  twoFactorEnabled: boolean;
  /** F01: when a 2FA code was last entered for this session (epoch ms), or null. */
  stepUpAt: number | null;
}
