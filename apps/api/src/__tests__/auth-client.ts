import type { Express } from 'express';
import request from 'supertest';
import type { Response } from 'supertest';

import { CSRF_HEADER } from '../middleware/csrf';

export interface AuthClient {
  agent: ReturnType<typeof request.agent>;
  get(path: string): Promise<Response>;
  /** Sends the current CSRF token; picks up a re-issued one from the response. */
  post(path: string, body?: object): Promise<Response>;
  patch(path: string, body?: object): Promise<Response>;
  put(path: string, body?: object): Promise<Response>;
  delete(path: string): Promise<Response>;
  /** A POST with no CSRF header, for negative tests. */
  postWithoutCsrf(path: string, body?: object): Promise<Response>;
  /** Fetches a token for the current session, as the web client does after CSRF_INVALID. */
  refreshCsrf(): Promise<void>;
  readonly csrfToken: string;
}

/**
 * A browser-like client: one cookie jar, a CSRF token fetched up front, and a fixed client IP
 * (X-Forwarded-For; test env trusts one proxy hop) so rate limits can be isolated per test.
 */
export async function authClient(app: Express, ip = '203.0.113.10'): Promise<AuthClient> {
  // One server per client, bound to IPv4 loopback: supertest's default per-request `::` server can
  // share a port with an IPv4-only local app and get its responses (see memory: port collision).
  const server = app.listen(0, '127.0.0.1');
  server.unref();
  // Wait for the bind: an unbound server makes supertest start its own on `::`.
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const agent = request.agent(server);
  let csrfToken = '';

  const remember = (res: Response) => {
    const issued = res.headers[CSRF_HEADER];
    if (typeof issued === 'string') csrfToken = issued;
    return res;
  };

  remember(await agent.get('/api/v1/auth/csrf').set('X-Forwarded-For', ip));

  return {
    agent,
    get: async (path) => remember(await agent.get(path).set('X-Forwarded-For', ip)),
    post: async (path, body) =>
      remember(
        await agent
          .post(path)
          .set('X-Forwarded-For', ip)
          .set(CSRF_HEADER, csrfToken)
          .send(body ?? {}),
      ),
    patch: async (path, body) =>
      remember(
        await agent
          .patch(path)
          .set('X-Forwarded-For', ip)
          .set(CSRF_HEADER, csrfToken)
          .send(body ?? {}),
      ),
    put: async (path, body) =>
      remember(
        await agent
          .put(path)
          .set('X-Forwarded-For', ip)
          .set(CSRF_HEADER, csrfToken)
          .send(body ?? {}),
      ),
    delete: async (path) =>
      remember(await agent.delete(path).set('X-Forwarded-For', ip).set(CSRF_HEADER, csrfToken)),
    postWithoutCsrf: (path, body) =>
      agent
        .post(path)
        .set('X-Forwarded-For', ip)
        .send(body ?? {})
        .then((res) => res),
    refreshCsrf: async () => {
      remember(await agent.get('/api/v1/auth/csrf').set('X-Forwarded-For', ip));
    },
    get csrfToken() {
      return csrfToken;
    },
  };
}
