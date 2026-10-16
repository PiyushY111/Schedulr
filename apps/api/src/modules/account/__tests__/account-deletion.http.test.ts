import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';
import {
  createBooking,
  createEventType,
  createOwner,
  flushTestRedis,
  truncateAll,
} from '@scheduler/testing';

import { authClient } from '../../../__tests__/auth-client';
import type { AuthClient } from '../../../__tests__/auth-client';
import { appWith, testEnv } from '../../../__tests__/helpers';
import { createFakeMedia } from '../../../lib/media/fake-media';
import type { FakeMedia } from '../../../lib/media/fake-media';

/** Multi-user (2026-10-16): an account holder can delete their account and all its data. */
const EMAIL = 'leaving@example.com';
const PASSWORD = 'violet-teapot-orbit-42';
const DELETE = '/api/v1/me/delete-account';

let prisma: PrismaClient;
let redis: Redis;
let userId: string;
let media: FakeMedia;
const app = () => appWith({ env: testEnv(), prisma, redis, media });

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
  media = createFakeMedia();
  ({
    user: { id: userId },
  } = await createOwner(prisma, { email: EMAIL, password: PASSWORD, username: 'leaving' }));
});

async function browser(ip: string): Promise<AuthClient> {
  const client = await authClient(app(), ip);
  const res = await client.post('/api/v1/auth/login', { email: EMAIL, password: PASSWORD });
  expect(res.status).toBe(200);
  return client;
}

describe('POST /me/delete-account', () => {
  it('needs the username typed to confirm, and keeps the account otherwise', async () => {
    const client = await browser('198.51.100.1');

    const res = await client.post(DELETE, { username: 'someone-else' });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
    expect(await prisma.user.count()).toBe(1);
  });

  it('refuses while bookings are still coming up, saying how many', async () => {
    const eventType = await createEventType(prisma, userId);
    await createBooking(
      prisma,
      { hostId: userId, eventTypeId: eventType.id },
      { startUtc: new Date(Date.now() + 86_400_000) },
    );
    const client = await browser('198.51.100.2');

    const res = await client.post(DELETE, { username: 'leaving' });

    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({
      code: 'ACCOUNT_HAS_UPCOMING_BOOKINGS',
      details: { upcoming: 1 },
    });
    expect(await prisma.user.count()).toBe(1);
  });

  it('deletes the account, signs out every browser and takes the booking page down', async () => {
    const eventType = await createEventType(prisma, userId);
    await createBooking(
      prisma,
      { hostId: userId, eventTypeId: eventType.id },
      { startUtc: new Date(Date.now() - 86_400_000) },
    );
    const here = await browser('198.51.100.3');
    const elsewhere = await browser('198.51.100.4');

    const res = await here.post(DELETE, { username: 'Leaving' });

    expect(res.status).toBe(204);
    expect(String(res.headers['set-cookie'])).toMatch(/Expires=Thu, 01 Jan 1970/);
    expect(await prisma.user.findUnique({ where: { id: userId } })).toBeNull();
    expect((await here.get('/api/v1/auth/me')).status).toBe(401);
    expect((await elsewhere.get('/api/v1/auth/me')).status).toBe(401);
    expect((await elsewhere.get('/api/v1/public/leaving')).status).toBe(404);
  });

  it('deletes the profile photo from storage too', async () => {
    const avatarId = `${userId}/7f7c2c1e-9a55-4d8e-9c0f-3a1b2c3d4e5f.webp`;
    await media.put(`avatars/${avatarId}`, {
      body: new Uint8Array([1]),
      contentType: 'image/webp',
    });
    await prisma.user.update({
      where: { id: userId },
      data: { avatarPublicId: avatarId, avatarVersion: 1 },
    });
    const client = await browser('198.51.100.5');

    expect((await client.post(DELETE, { username: 'leaving' })).status).toBe(204);

    expect(media.destroyed).toEqual([`avatars/${avatarId}`]);
  });
});
