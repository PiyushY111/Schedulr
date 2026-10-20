import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { silentLogger } from '../../__tests__/helpers';
import type { AuthContext } from '../../modules/sessions/auth-context';
import { errorHandler } from '../error-handler';
import { isRecentAuthRequired, REAUTH_MAX_AGE_MS, requireRecentAuth } from '../require-recent-auth';

const LOGIN_AT = 1_760_000_000_000;

function app(auth: AuthContext | undefined, nowMs: number) {
  const server = express();
  server.use((req, _res, next) => {
    if (auth !== undefined) req.auth = auth;
    next();
  });
  server.post('/sensitive', requireRecentAuth({ clock: { now: () => nowMs } }), (_req, res) =>
    res.json({ ok: true }),
  );
  server.use(errorHandler(silentLogger));
  return server;
}

const owner: AuthContext = {
  userId: 'u',
  sessionId: 's',
  role: 'OWNER',
  isAdmin: false,
  authenticatedAt: LOGIN_AT,
  twoFactorEnabled: false,
  stepUpAt: null,
};

describe('requireRecentAuth', () => {
  it('lets a fresh login through', async () => {
    await request(app(owner, LOGIN_AT + 60_000))
      .post('/sensitive')
      .expect(200);
  });

  it('still allows the last moment of the 10-minute window', async () => {
    await request(app(owner, LOGIN_AT + REAUTH_MAX_AGE_MS))
      .post('/sensitive')
      .expect(200);
  });

  it('answers 403 REAUTH_REQUIRED once the login is older than 10 minutes', async () => {
    const res = await request(app(owner, LOGIN_AT + REAUTH_MAX_AGE_MS + 1)).post('/sensitive');

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('REAUTH_REQUIRED');
  });

  describe('with two-factor sign-in on (F01 step-up)', () => {
    const withTwoFactor = (stepUpAt: number | null): AuthContext => ({
      ...owner,
      twoFactorEnabled: true,
      stepUpAt,
    });

    it('lets a session through whose code was entered in the last 10 minutes', async () => {
      await request(app(withTwoFactor(LOGIN_AT), LOGIN_AT + REAUTH_MAX_AGE_MS))
        .post('/sensitive')
        .expect(200);
    });

    it('answers 403 STEP_UP_REQUIRED after a fresh password-only sign-in', async () => {
      const res = await request(app(withTwoFactor(null), LOGIN_AT + 60_000)).post('/sensitive');

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('STEP_UP_REQUIRED');
    });

    it('answers 403 STEP_UP_REQUIRED once the code is older than 10 minutes', async () => {
      const res = await request(
        app(withTwoFactor(LOGIN_AT), LOGIN_AT + REAUTH_MAX_AGE_MS + 1),
      ).post('/sensitive');

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('STEP_UP_REQUIRED');
    });
  });

  it('answers 401 without a session (auth runs first anyway)', async () => {
    const res = await request(app(undefined, LOGIN_AT)).post('/sensitive');

    expect(res.status).toBe(401);
  });

  it('marks its handlers so the sensitive-route audit can find them', () => {
    expect(isRecentAuthRequired(requireRecentAuth({ clock: { now: () => 0 } }))).toBe(true);
    expect(isRecentAuthRequired(() => undefined)).toBe(false);
  });
});
