import { Redis } from 'ioredis';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';
import { publicProfileSchema } from '@scheduler/shared';
import { createOwner, flushTestRedis, truncateAll } from '@scheduler/testing';

import { authClient } from '../../../__tests__/auth-client';
import type { AuthClient } from '../../../__tests__/auth-client';
import { appWith, testEnv } from '../../../__tests__/helpers';

const EMAIL = 'jane@example.com';
const PASSWORD = 'violet-teapot-orbit-42';

let prisma: PrismaClient;
let redis: Redis;
const app = () => appWith({ env: testEnv(), prisma, redis });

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
  await createOwner(prisma, {
    email: EMAIL,
    password: PASSWORD,
    username: 'jane',
    name: 'Jane Doe',
    bio: 'I schedule things.',
    timeZone: 'Asia/Kolkata',
  });
});

async function owner(): Promise<AuthClient> {
  const client = await authClient(app());
  await client.post('/api/v1/auth/login', { email: EMAIL, password: PASSWORD });
  return client;
}

describe('PATCH /me/profile', () => {
  it('updates name, bio and username (normalised) and returns me', async () => {
    const client = await owner();

    const res = await client.patch('/api/v1/me/profile', {
      name: ' Jane Q. Doe ',
      bio: 'Hello\nworld',
      username: 'Jane-Q',
    });

    expect(res.status).toBe(200);
    expect(res.body.data.me).toMatchObject({
      name: 'Jane Q. Doe',
      bio: 'Hello\nworld',
      username: 'jane-q',
    });
  });

  it('clears the bio with an empty string', async () => {
    const client = await owner();

    const res = await client.patch('/api/v1/me/profile', { bio: '' });

    expect(res.body.data.me.bio).toBeNull();
  });

  it.each([
    [{ username: 'ab' }],
    [{ username: 'admin' }],
    [{ username: 'ab--c' }],
    [{ bio: 'b'.repeat(501) }],
    [{}],
  ])('rejects %j with 400', async (body) => {
    const client = await owner();

    expect((await client.patch('/api/v1/me/profile', body)).status).toBe(400);
  });

  it('answers 409 USERNAME_TAKEN when the name belongs to someone else (case-insensitive)', async () => {
    // Only one user can exist today, so free the owner index for a second row (co-hosts in Phase 13).
    await prisma.$executeRawUnsafe('DROP INDEX users_single_owner');
    try {
      await createOwner(prisma, { email: 'other@example.com', username: 'taken-name' });
      const client = await owner();

      const res = await client.patch('/api/v1/me/profile', { username: 'Taken-Name' });

      expect(res.status).toBe(409);
      expect(res.body.error).toMatchObject({
        code: 'USERNAME_TAKEN',
        details: { reason: 'taken' },
      });
    } finally {
      await truncateAll(prisma);
      await prisma.$executeRawUnsafe(
        `CREATE UNIQUE INDEX "users_single_owner" ON "users" ((true)) WHERE "role" = 'OWNER'`,
      );
    }
  });
});

describe('PATCH /me/preferences', () => {
  it('updates preferences', async () => {
    const client = await owner();

    const res = await client.patch('/api/v1/me/preferences', {
      timeZone: 'America/New_York',
      weekStart: 'SUNDAY',
      timeFormat: 'H12',
      locale: 'en',
    });

    expect(res.body.data.me).toMatchObject({
      timeZone: 'America/New_York',
      weekStart: 'SUNDAY',
      timeFormat: 'H12',
      locale: 'en',
    });
  });

  it.each([[{ timeZone: 'Mars/Base' }], [{ locale: 'hi' }]])('rejects %j', async (body) => {
    const client = await owner();

    expect((await client.patch('/api/v1/me/preferences', body)).status).toBe(400);
  });

  it('accepts Asia/Kolkata', async () => {
    const client = await owner();

    expect(
      (await client.patch('/api/v1/me/preferences', { timeZone: 'Asia/Kolkata' })).status,
    ).toBe(200);
  });
});

describe('GET /users/username-availability', () => {
  const check = (client: AuthClient, username: string) =>
    client.get(`/api/v1/users/username-availability?username=${encodeURIComponent(username)}`);

  it('reports my own username as available', async () => {
    const client = await owner();

    expect((await check(client, 'JANE')).body.data).toEqual({ available: true });
  });

  it('reports free and unusable names with a reason', async () => {
    const client = await owner();

    expect((await check(client, 'someone-new')).body.data).toEqual({ available: true });
    expect((await check(client, 'ab')).body.data).toEqual({ available: false, reason: 'length' });
    expect((await check(client, 'a--b')).body.data).toEqual({ available: false, reason: 'format' });
    expect((await check(client, 'admin')).body.data).toEqual({
      available: false,
      reason: 'reserved',
    });
  });

  it('is owner-only and rate limited (60 per minute)', async () => {
    expect(
      (await request(app()).get('/api/v1/users/username-availability?username=x')).status,
    ).toBe(401);
    const client = await owner();
    for (let i = 0; i < 60; i += 1) await check(client, `name-${String(i)}`);

    expect((await check(client, 'one-more')).status).toBe(429);
  });
});

describe('GET /public/users/:username', () => {
  it('returns only public fields, cacheable for a minute, for any case', async () => {
    const res = await request(app()).get('/api/v1/public/users/JANE');

    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('public, max-age=60');
    expect(Object.keys(res.body.data).sort()).toEqual(
      ['avatarUrl', 'bio', 'name', 'timeZone', 'username'].sort(),
    );
    expect(publicProfileSchema.parse(res.body.data)).toEqual({
      username: 'jane',
      name: 'Jane Doe',
      bio: 'I schedule things.',
      avatarUrl: null,
      timeZone: 'Asia/Kolkata',
    });
    expect(JSON.stringify(res.body)).not.toMatch(/jane@example\.com|"id"|passwordHash/);
  });

  it.each(['nobody', 'admin', 'no--pe', 'x'])('answers 404 for %s', async (username) => {
    const res = await request(app()).get(`/api/v1/public/users/${username}`);

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('never touches the database for a reserved or malformed name', async () => {
    const counting = { calls: 0 };
    const spyPrisma = new Proxy(prisma, {
      get(target, key, receiver) {
        if (key === 'user') counting.calls += 1;
        return Reflect.get(target, key, receiver) as unknown;
      },
    });

    await request(appWith({ env: testEnv(), prisma: spyPrisma, redis })).get(
      '/api/v1/public/users/admin',
    );

    expect(counting.calls).toBe(0);
  });
});
