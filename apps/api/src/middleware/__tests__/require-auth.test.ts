import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { silentLogger } from '../../__tests__/helpers';
import type { AuthContext } from '../../modules/sessions/auth-context';
import { errorHandler } from '../error-handler';
import { requireAuth } from '../require-auth';
import { requireOwner } from '../require-owner';

function guarded(auth: AuthContext | undefined) {
  const app = express();
  app.use((req, _res, next) => {
    if (auth !== undefined) req.auth = auth;
    next();
  });
  app.get('/owner', requireAuth, requireOwner, (_req, res) => res.json({ ok: true }));
  app.use(errorHandler(silentLogger));
  return app;
}

describe('requireAuth + requireOwner', () => {
  it('401 without a session', async () => {
    const res = await request(guarded(undefined)).get('/owner');

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('403 for a signed-in user who is not the owner (future co-hosts)', async () => {
    const coHost = { userId: 'u', sessionId: 's', role: 'CO_HOST' } as unknown as AuthContext;

    const res = await request(guarded(coHost)).get('/owner');

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('passes the owner through', async () => {
    await request(
      guarded({
        userId: 'u',
        sessionId: 's',
        role: 'OWNER',
        isAdmin: false,
        authenticatedAt: 0,
        twoFactorEnabled: false,
        stepUpAt: null,
      }),
    )
      .get('/owner')
      .expect(200);
  });
});
