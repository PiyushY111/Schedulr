import type { AuthContext } from '../modules/sessions/auth-context';

declare global {
  namespace Express {
    interface Request {
      /** Validated or generated per-request id (see middleware/request-id.ts). */
      requestId: string;
      /** Parsed input from `validate()`; each part is set only when a schema was given. */
      valid: { body?: unknown; query?: unknown; params?: unknown };
      /** Set by middleware/session.ts for a valid session; undefined for anonymous requests. */
      auth?: AuthContext;
      /** Set by lib/rate-limit/client-ip.ts: the client address limits and logs use. */
      clientIp?: string | undefined;
    }
  }
}

export {};
