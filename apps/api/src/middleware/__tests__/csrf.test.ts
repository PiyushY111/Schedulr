import cookieParser from 'cookie-parser';
import express from 'express';
import type { Express } from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { silentLogger } from '../../__tests__/helpers';
import { CSRF_COOKIE, CSRF_HEADER, createCsrf, csrfCookieName, resolveCsrfSecret } from '../csrf';
import { errorHandler } from '../error-handler';
import { requestId } from '../request-id';

const SECRET = 'test-csrf-secret-that-is-at-least-32-chars';

/** Test app: `x-test-session` stands in for the session middleware (M2) that sets req.auth. */
function csrfApp({ secureCookie = false } = {}): Express {
  const csrf = createCsrf({ secret: SECRET, secureCookie });
  const app = express();
  app.use(requestId());
  app.use(cookieParser());
  app.use((req, _res, next) => {
    const sessionId = req.get('x-test-session');
    if (sessionId !== undefined)
      req.auth = {
        sessionId,
        userId: 'u1',
        role: 'OWNER',
        isAdmin: false,
        authenticatedAt: 0,
        twoFactorEnabled: false,
        stepUpAt: null,
      };
    next();
  });
  app.get('/csrf', csrf.route);
  app.use(csrf.protect);
  app.get('/thing', (_req, res) => res.json({ ok: true }));
  app.post('/thing', (_req, res) => res.json({ ok: true }));
  app.delete('/thing', (_req, res) => res.json({ ok: true }));
  app.use(errorHandler(silentLogger));
  return app;
}

async function fetchToken(app: Express, sessionId?: string) {
  const req = request(app).get('/csrf');
  const res = await (sessionId === undefined ? req : req.set('x-test-session', sessionId));
  const token = res.body.data.token as string;
  return { res, token, cookie: `${CSRF_COOKIE}=${token}` };
}

describe('GET /csrf', () => {
  it('returns a token and sets a readable, SameSite=Lax cookie on /', async () => {
    const { res, token } = await fetchToken(csrfApp());

    expect(token).toMatch(/^[\w-]+\.[\w-]+$/);
    const setCookie = String(res.headers['set-cookie']);
    expect(setCookie).toContain(`${CSRF_COOKIE}=${token}`);
    expect(setCookie).toContain('Path=/');
    expect(setCookie).toContain('SameSite=Lax');
    expect(setCookie).not.toContain('HttpOnly');
    expect(setCookie).not.toContain('Secure');
  });

  it('uses a Secure __Host-csrf cookie when configured for production', async () => {
    const { res, token } = await fetchToken(csrfApp({ secureCookie: true }));

    expect(String(res.headers['set-cookie'])).toMatch(/^__Host-csrf=.*Secure/);
    expect(csrfCookieName(true)).toBe('__Host-csrf');
    expect(csrfCookieName(false)).toBe(CSRF_COOKIE);
    expect(token).toBeTruthy();
  });

  it('forbids caching the token response', async () => {
    const { res } = await fetchToken(csrfApp());

    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('issues a different token every time', async () => {
    const app = csrfApp();

    expect((await fetchToken(app)).token).not.toBe((await fetchToken(app)).token);
  });
});

describe('requireCsrf', () => {
  it('lets safe methods through without a token', async () => {
    await request(csrfApp()).get('/thing').expect(200);
  });

  it('rejects a POST without the header → 403 CSRF_INVALID', async () => {
    const app = csrfApp();
    const { cookie } = await fetchToken(app);

    const res = await request(app).post('/thing').set('Cookie', cookie);

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('CSRF_INVALID');
  });

  it('rejects a POST without the cookie', async () => {
    const app = csrfApp();
    const { token } = await fetchToken(app);

    await request(app).post('/thing').set(CSRF_HEADER, token).expect(403);
  });

  it('rejects a header that does not match the cookie', async () => {
    const app = csrfApp();
    const first = await fetchToken(app);
    const second = await fetchToken(app);

    await request(app)
      .post('/thing')
      .set('Cookie', first.cookie)
      .set(CSRF_HEADER, second.token)
      .expect(403);
  });

  it('rejects a token issued for session A when used by session B', async () => {
    const app = csrfApp();
    const { cookie, token } = await fetchToken(app, 'session-a');

    await request(app)
      .post('/thing')
      .set('x-test-session', 'session-b')
      .set('Cookie', cookie)
      .set(CSRF_HEADER, token)
      .expect(403);
  });

  it('rejects an anonymous token once the user has a session', async () => {
    const app = csrfApp();
    const { cookie, token } = await fetchToken(app);

    await request(app)
      .post('/thing')
      .set('x-test-session', 'session-a')
      .set('Cookie', cookie)
      .set(CSRF_HEADER, token)
      .expect(403);
  });

  it.each(['no-dot', 'a.b.c', '.', 'forged.signature'])(
    'rejects a malformed or forged token %j',
    async (token) => {
      await request(csrfApp())
        .post('/thing')
        .set('Cookie', `${CSRF_COOKIE}=${token}`)
        .set(CSRF_HEADER, token)
        .expect(403);
    },
  );

  it('rejects a token signed with another secret', async () => {
    const other = createCsrf({
      secret: 'another-secret-that-is-at-least-32-chars',
      secureCookie: false,
    });
    const foreign = express();
    foreign.get('/csrf', other.route);
    const { token, cookie } = await fetchToken(foreign);

    await request(csrfApp())
      .post('/thing')
      .set('Cookie', cookie)
      .set(CSRF_HEADER, token)
      .expect(403);
  });

  it('accepts a valid token under the __Host- cookie name', async () => {
    const app = csrfApp({ secureCookie: true });
    const { token } = await fetchToken(app);

    await request(app)
      .post('/thing')
      .set('Cookie', `__Host-csrf=${token}`)
      .set(CSRF_HEADER, token)
      .expect(200);
  });

  it('accepts a valid anonymous token', async () => {
    const app = csrfApp();
    const { cookie, token } = await fetchToken(app);

    await request(app).post('/thing').set('Cookie', cookie).set(CSRF_HEADER, token).expect(200);
  });

  it('accepts a valid session-bound token on DELETE', async () => {
    const app = csrfApp();
    const { cookie, token } = await fetchToken(app, 'session-a');

    await request(app)
      .delete('/thing')
      .set('x-test-session', 'session-a')
      .set('Cookie', cookie)
      .set(CSRF_HEADER, token)
      .expect(200);
  });
});

describe('issueToken', () => {
  it('sets the cookie and the X-CSRF-Token response header (used after login / logout)', async () => {
    const csrf = createCsrf({ secret: SECRET, secureCookie: false });
    const app = express();
    app.post('/login', (_req, res) => {
      csrf.issueToken(res, 'new-session');
      res.status(204).end();
    });

    const res = await request(app).post('/login');

    const token = String(res.headers[CSRF_HEADER]);
    expect(token).toMatch(/^[\w-]+\.[\w-]+$/);
    expect(String(res.headers['set-cookie'])).toContain(`${CSRF_COOKIE}=${token}`);
  });
});

describe('resolveCsrfSecret', () => {
  it('uses CSRF_SECRET when set', () => {
    expect(resolveCsrfSecret({ CSRF_SECRET: SECRET })).toBe(SECRET);
  });

  it('falls back to a random per-process secret in development', () => {
    const secret = resolveCsrfSecret({ CSRF_SECRET: undefined });

    expect(secret.length).toBeGreaterThanOrEqual(32);
    expect(resolveCsrfSecret({ CSRF_SECRET: undefined })).not.toBe(secret);
  });
});
