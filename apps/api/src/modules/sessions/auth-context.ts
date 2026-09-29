/** Mirrors the Prisma `UserRole` enum; declared here so middleware types need no @scheduler/db import. */
export type AuthRole = 'OWNER';

/** Attached to `req.auth` by middleware/session.ts when the request carries a valid session. */
export interface AuthContext {
  userId: string;
  sessionId: string;
  role: AuthRole;
}
