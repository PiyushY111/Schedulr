import corsMiddleware from 'cors';
import type { RequestHandler } from 'express';

/** Allow-list CORS with credentials. Unknown origins get no CORS headers (the browser blocks them). */
export function cors(allowedOrigins: readonly string[]): RequestHandler {
  const allowed = new Set(allowedOrigins);
  return corsMiddleware({
    origin: (origin, callback) => {
      callback(null, origin === undefined || allowed.has(origin));
    },
    credentials: true,
    // Read by the web client: the CSRF token re-issued after login/logout, and lockout timing.
    exposedHeaders: ['X-CSRF-Token', 'Retry-After'],
  });
}
