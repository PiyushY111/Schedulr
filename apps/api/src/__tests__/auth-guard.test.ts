import { Redis } from 'ioredis';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';
import { createOwner, flushTestRedis, truncateAll } from '@scheduler/testing';

import { CSRF_HEADER } from '../middleware/csrf';
import { createSessionCache } from '../modules/sessions/session.cache';
import { createSessionRepository } from '../modules/sessions/session.repository';
import { createSessionService } from '../modules/sessions/session.service';

import { appWith, silentLogger, testEnv } from './helpers';

let prisma: PrismaClient;
let redis: Redis;
let cookie: string;
let sessionId: string;

const env = testEnv({ BULL_BOARD_ENABLED: 'true' });
const app = () => appWith({ env, prisma, redis });
const sessions = () =>
  createSessionService({
    repository: createSessionRepository(prisma),
    cache: createSessionCache(redis),
    env,
    logger: silentLogger,
  });

beforeAll(() => {
  prisma = createPrismaClient({ url: inject('databaseUrl') });
  redis = new Redis(inject('redisUrl'));
});

afterAll(async () => {
  await prisma.$disconnect();
  await redis.quit();
});

beforeEach(async () => {
  await truncateAll(prisma);
  await flushTestRedis(redis);
  // The operator (multi-user): Bull Board below is admin-only; owner routes ignore the flag.
  const { user } = await createOwner(prisma, { isAdmin: true });
  const { token, auth } = await sessions().createSession(user.id, {});
  cookie = `${env.SESSION_COOKIE_NAME}=${token}`;
  sessionId = auth.sessionId;
});

const clearsSessionCookie = (setCookie: unknown) =>
  String(setCookie).includes(`${env.SESSION_COOKIE_NAME}=;`) &&
  String(setCookie).includes('Expires=Thu, 01 Jan 1970');

describe('owner routes are secure by default', () => {
  it('rejects an anonymous request with the 401 envelope', async () => {
    const res = await request(app()).get('/api/v1/anything');

    expect(res.status).toBe(401);
    expect(res.body).toMatchObject({ success: false, error: { code: 'UNAUTHORIZED' } });
  });

  it('answers 401, not 403 CSRF, for an anonymous POST', async () => {
    await request(app()).post('/api/v1/anything').expect(401);
  });

  it('rejects a garbage cookie and clears it', async () => {
    const res = await request(app())
      .get('/api/v1/anything')
      .set('Cookie', `${env.SESSION_COOKIE_NAME}=garbage`);

    expect(res.status).toBe(401);
    expect(clearsSessionCookie(res.headers['set-cookie'])).toBe(true);
  });

  it('lets a valid session through (unknown route → 404, not 401)', async () => {
    const res = await request(app()).get('/api/v1/anything').set('Cookie', cookie);

    expect(res.status).toBe(404);
    expect(res.headers['set-cookie']).toBeUndefined();
  });

  it('keeps the owner logged in after Redis is flushed (Redis is only a cache)', async () => {
    await flushTestRedis(redis);

    await request(app()).get('/api/v1/anything').set('Cookie', cookie).expect(404);
  });

  it('rejects the cookie once the session is revoked, and clears it', async () => {
    const agent = request.agent(app());
    await agent.get('/api/v1/anything').set('Cookie', cookie).expect(404);

    await sessions().revokeSession(sessionId);
    const res = await agent.get('/api/v1/anything').set('Cookie', cookie);

    expect(res.status).toBe(401);
    expect(clearsSessionCookie(res.headers['set-cookie'])).toBe(true);
  });

  it('requires CSRF on unsafe owner requests once authenticated', async () => {
    const res = await request(app()).post('/api/v1/anything').set('Cookie', cookie);

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('CSRF_INVALID');
  });

  it('accepts a CSRF token bound to the current session', async () => {
    const agent = request.agent(app());
    const { body } = await agent.get('/api/v1/auth/csrf').set('Cookie', cookie).expect(200);
    const token = body.data.token as string;

    await agent
      .post('/api/v1/anything')
      .set('Cookie', `${cookie}; csrf=${token}`)
      .set(CSRF_HEADER, token)
      .expect(404);
  });
});

describe('public routes', () => {
  it.each(['/api/v1/meta', '/api/v1/auth/csrf', '/health'])('%s needs no session', async (path) => {
    await request(app()).get(path).expect(200);
  });
});

describe('Bull Board', () => {
  it('rejects anonymous access with 401', async () => {
    await request(app()).get('/admin/queues').expect(401);
  });

  it('serves the dashboard to the owner', async () => {
    const res = await request(app()).get('/admin/queues').set('Cookie', cookie);

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/html/);
  });
});
