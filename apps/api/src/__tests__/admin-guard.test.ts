import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';
import { createOwner, flushTestRedis, truncateAll } from '@scheduler/testing';

import { buildServices } from '../app-services';
import { listRouteHandlers } from '../lib/route-table';
import { apiRoutes } from '../routes';

import { authClient } from './auth-client';
import type { AuthClient } from './auth-client';
import { appWith, stubDeps, testEnv } from './helpers';

/**
 * Multi-user (2026-10-16): the Email section, sending domains and Bull Board are the operator's.
 * Walks the real route table, so a route added under these prefixes is covered automatically.
 */
const ADMIN_EMAIL = 'ops@example.com';
const env = testEnv({ BULL_BOARD_ENABLED: 'true', ADMIN_EMAILS: ADMIN_EMAIL });

/** Anonymous email routes (unsubscribe, tracking pixels/clicks) stay public. */
const PUBLIC_EMAIL = /^\/email\/(unsubscribe|t)\//;
const deps = stubDeps({ env });
const adminRoutes = listRouteHandlers(apiRoutes(deps, buildServices(deps)))
  .filter((route) => route.path.startsWith('/email') && !PUBLIC_EMAIL.test(route.path))
  .map((route) => ({
    method: route.method.toLowerCase() as 'get' | 'post' | 'put' | 'patch' | 'delete',
    path: `/api/v1${route.path.replaceAll(/:\w+/g, '7d1c2b3a-0000-4000-8000-000000000001')}`,
  }));

let prisma: PrismaClient;
let redis: Redis;
const app = () => appWith({ env, prisma, redis });

async function signedIn(email: string, verified: boolean): Promise<AuthClient> {
  const { password } = await createOwner(prisma, {
    email,
    emailVerifiedAt: verified ? new Date() : null,
  });
  const client = await authClient(app(), `198.51.100.${String(Math.floor(Math.random() * 200))}`);
  await client.post('/api/v1/auth/login', { email, password });
  return client;
}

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
});

describe('operator-only routes (multi-user)', () => {
  it('finds the admin routes to check', () => {
    expect(adminRoutes.length).toBeGreaterThan(15);
  });

  it('answers 403 to an ordinary account on every admin route', async () => {
    const user = await signedIn('sam@example.com', true);

    for (const { method, path } of adminRoutes) {
      const res = await user[method](path);
      expect([path, res.status]).toEqual([path, 403]);
    }
  });

  it('answers 403 to an unverified account using an admin email', async () => {
    const pending = await signedIn(ADMIN_EMAIL, false);

    expect((await pending.get('/api/v1/email/messages')).status).toBe(403);
  });

  it('lets the verified admin in', async () => {
    const admin = await signedIn(ADMIN_EMAIL, true);

    expect((await admin.get('/api/v1/email/messages')).status).toBe(200);
    expect((await admin.get('/api/v1/email/domains')).status).toBe(200);
  });

  it('keeps Bull Board for the admin', async () => {
    const user = await signedIn('sam@example.com', true);
    const admin = await signedIn(ADMIN_EMAIL, true);

    expect((await user.get('/admin/queues')).status).toBe(403);
    expect((await admin.get('/admin/queues')).status).not.toBe(403);
  });

  it('tells the web app who is an admin (me.isAdmin)', async () => {
    const user = await signedIn('sam@example.com', true);
    const admin = await signedIn(ADMIN_EMAIL, true);

    expect((await user.get('/api/v1/auth/me')).body.data.me.isAdmin).toBe(false);
    expect((await admin.get('/api/v1/auth/me')).body.data.me.isAdmin).toBe(true);
  });
});
