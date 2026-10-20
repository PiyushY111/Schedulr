import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';

import { silentLogger } from '../../../__tests__/helpers';
import { POLICIES } from '../../../lib/rate-limit/policies';
import { errorHandler } from '../../../middleware/error-handler';
import { requireRecentAuth } from '../../../middleware/require-recent-auth';
import type { AuthContext } from '../../sessions/auth-context';
import { emailAdminRoutes } from '../email-admin.routes';
import type { MessagesService } from '../messages.service';
import type { SuppressionsService } from '../suppressions.service';
import type { TestSendService } from '../test-send.service';

const LOGIN_AT = 1_760_000_000_000;
const STALE = LOGIN_AT + 60 * 60_000;
const SUPPRESSION = '0b8f3c3e-7a52-4f6e-9a1d-2f6c1d5e8a90';

const owner: AuthContext = {
  userId: '11111111-1111-4111-8111-111111111111',
  sessionId: 's',
  role: 'OWNER',
  isAdmin: false,
  authenticatedAt: LOGIN_AT,
  twoFactorEnabled: false,
  stepUpAt: null,
};

function app(nowMs: number) {
  const send = vi.fn(() => Promise.resolve({ queued: true as const, to: 'owner@example.test' }));
  const remove = vi.fn((_userId: string, _id: string, _options: object) => Promise.resolve());
  const testSend = { templates: vi.fn(() => []), send } as unknown as TestSendService;
  const suppressions = { list: vi.fn(), add: vi.fn(), remove } as unknown as SuppressionsService;
  const server = express();
  server.use(express.json());
  server.use((req, _res, next) => {
    req.auth = owner;
    next();
  });
  server.use(
    '/email',
    emailAdminRoutes({
      messages: {} as MessagesService,
      suppressions,
      testSend,
      stats: {} as never,
      resendLimiter: {
        policy: POLICIES.ownerEmailResendUser,
        consume: vi.fn(),
      },
      recentAuth: requireRecentAuth({ clock: { now: () => nowMs } }),
    }),
  );
  server.use(errorHandler(silentLogger));
  return { server, send, remove };
}

describe('email admin re-auth rules (Phase 10 M6)', () => {
  it('sends a test to the owner’s own address without a fresh sign-in', async () => {
    const { server, send } = app(STALE);

    await request(server)
      .post('/email/test-send')
      .send({ template: 'booking.reminder' })
      .expect(202);

    expect(send).toHaveBeenCalled();
  });

  it('wants a fresh sign-in to send a test to another address (403), and allows it after', async () => {
    const stale = app(STALE);
    const fresh = app(LOGIN_AT + 60_000);
    const body = { template: 'booking.reminder', to: 'someone@example.test' };

    const res = await request(stale.server).post('/email/test-send').send(body).expect(403);
    await request(fresh.server).post('/email/test-send').send(body).expect(202);

    expect(res.body.error.code).toBe('REAUTH_REQUIRED');
    expect(stale.send).not.toHaveBeenCalled();
  });

  it('wants a fresh sign-in to remove a suppression', async () => {
    const stale = app(STALE);
    const fresh = app(LOGIN_AT + 60_000);

    await request(stale.server).delete(`/email/suppressions/${SUPPRESSION}`).expect(403);
    await request(fresh.server)
      .delete(`/email/suppressions/${SUPPRESSION}?confirmComplaint=true`)
      .expect(204);

    expect(stale.remove).not.toHaveBeenCalled();
    expect(fresh.remove).toHaveBeenCalledWith(owner.userId, SUPPRESSION, {
      confirmComplaint: true,
    });
  });
});
