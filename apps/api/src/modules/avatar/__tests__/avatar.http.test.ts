import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';
import { createOwner, flushTestRedis, truncateAll } from '@scheduler/testing';

import { authClient } from '../../../__tests__/auth-client';
import type { AuthClient } from '../../../__tests__/auth-client';
import { appWith, testEnv } from '../../../__tests__/helpers';
import { createFakeMedia } from '../../../lib/media/fake-media';
import type { FakeMedia } from '../../../lib/media/fake-media';

const EMAIL = 'jane@example.com';
const PASSWORD = 'violet-teapot-orbit-42';
const FOLDER = 'scheduler/test/avatars';
const GOOD = { format: 'png', bytes: 200_000, width: 800, height: 800 };

let prisma: PrismaClient;
let redis: Redis;
let media: FakeMedia;
let userId: string;
const app = () =>
  appWith({ env: testEnv({ CLOUDINARY_AVATAR_FOLDER: FOLDER }), prisma, redis, media });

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
  } = await createOwner(prisma, { email: EMAIL, password: PASSWORD }));
});

async function owner(): Promise<AuthClient> {
  const client = await authClient(app());
  await client.post('/api/v1/auth/login', { email: EMAIL, password: PASSWORD });
  return client;
}

/** signature → (browser uploads to the provider) → complete */
async function uploadAvatar(client: AuthClient, resource = GOOD) {
  const signed = await client.post('/api/v1/me/avatar/signature');
  const receipt = media.upload(String(signed.body.data.publicId), resource);
  const completed = await client.post('/api/v1/me/avatar/complete', receipt);
  return { signed, receipt, completed };
}

describe('POST /me/avatar/signature', () => {
  it('returns a server-chosen public id under my folder, with signed upload params', async () => {
    const client = await owner();

    const res = await client.post('/api/v1/me/avatar/signature');

    expect(res.status).toBe(200);
    expect(res.body.data.publicId).toMatch(
      new RegExp(
        `^${FOLDER}/${userId}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`,
      ),
    );
    expect(res.body.data).toMatchObject({ allowedFormats: 'jpg,png,webp', overwrite: false });
    expect(typeof res.body.data.signature).toBe('string');
    expect(Math.abs(Number(res.body.data.timestamp) - Date.now() / 1000)).toBeLessThan(5);
  });

  it('is limited to 10 per hour', async () => {
    const client = await owner();
    for (let i = 0; i < 10; i += 1) await client.post('/api/v1/me/avatar/signature');

    expect((await client.post('/api/v1/me/avatar/signature')).status).toBe(429);
  });
});

describe('POST /me/avatar/complete', () => {
  it('saves the avatar and returns me with the delivery URL; replaces and destroys the previous one', async () => {
    const client = await owner();
    const first = await uploadAvatar(client);

    const second = await uploadAvatar(client);

    expect(first.completed.status).toBe(200);
    expect(second.completed.body.data.me.avatarUrl).toBe(
      `https://fake.invalid/avatars/v${String(second.receipt.version)}/${second.receipt.publicId}`,
    );
    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    expect(user).toMatchObject({
      avatarPublicId: second.receipt.publicId,
      avatarVersion: second.receipt.version,
    });
    expect(media.destroyed).toEqual([first.receipt.publicId]);
  });

  it.each([
    [
      'another user',
      `${FOLDER}/00000000-0000-4000-8000-000000000000/7f7c2c1e-9a55-4d8e-9c0f-3a1b2c3d4e5f`,
    ],
    ['a traversal', `${FOLDER}/USER/../other/7f7c2c1e-9a55-4d8e-9c0f-3a1b2c3d4e5f`],
    ['another folder', `elsewhere/USER/7f7c2c1e-9a55-4d8e-9c0f-3a1b2c3d4e5f`],
  ])('rejects a public id belonging to %s with 400', async (_label, template) => {
    const client = await owner();
    const publicId = template.replace('USER', userId);
    const receipt = media.upload(publicId, GOOD);

    const res = await client.post('/api/v1/me/avatar/complete', receipt);

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
  });

  it('rejects a forged response signature', async () => {
    const client = await owner();
    const signed = await client.post('/api/v1/me/avatar/signature');
    const receipt = media.upload(String(signed.body.data.publicId), GOOD);

    const res = await client.post('/api/v1/me/avatar/complete', {
      ...receipt,
      signature: 'f'.repeat(64),
    });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
  });

  it('rejects an upload finished more than 10 minutes ago', async () => {
    const client = await owner();
    const signed = await client.post('/api/v1/me/avatar/signature');
    const publicId = String(signed.body.data.publicId);
    media.upload(publicId, GOOD);
    const staleVersion = Math.floor(Date.now() / 1000) - 11 * 60;

    const res = await client.post(
      '/api/v1/me/avatar/complete',
      media.receiptFor(publicId, staleVersion),
    );

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
  });

  it.each([
    ['a PDF', { ...GOOD, format: 'pdf' }],
    ['a 6 MB file', { ...GOOD, bytes: 6 * 1024 * 1024 }],
    ['a 64×64 image', { ...GOOD, width: 64, height: 64 }],
    ['a 9000×9000 image', { ...GOOD, width: 9000, height: 9000 }],
  ])('refuses %s with 400 UNSUPPORTED_MEDIA and destroys it', async (_label, resource) => {
    const client = await owner();

    const { completed, receipt } = await uploadAvatar(client, resource);

    expect(completed.status).toBe(400);
    expect(completed.body.error.code).toBe('UNSUPPORTED_MEDIA');
    expect(media.destroyed).toEqual([receipt.publicId]);
    expect(
      (await prisma.user.findUniqueOrThrow({ where: { id: userId } })).avatarPublicId,
    ).toBeNull();
  });
});

describe('DELETE /me/avatar', () => {
  it('destroys the avatar and clears it', async () => {
    const client = await owner();
    const { receipt } = await uploadAvatar(client);

    const res = await client.delete('/api/v1/me/avatar');

    expect(res.status).toBe(200);
    expect(res.body.data.me.avatarUrl).toBeNull();
    expect(media.destroyed).toEqual([receipt.publicId]);
  });

  it('keeps the avatar (503) when media storage cannot delete it, so nothing stays public unreferenced', async () => {
    const client = await owner();
    const { receipt } = await uploadAvatar(client);
    media.failNextDestroy();

    const res = await client.delete('/api/v1/me/avatar');

    expect(res.status).toBe(503);
    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    expect(user.avatarPublicId).toBe(receipt.publicId);
  });

  it('is fine without an avatar', async () => {
    const client = await owner();

    expect((await client.delete('/api/v1/me/avatar')).status).toBe(200);
    expect(media.destroyed).toEqual([]);
  });
});

describe('public profile', () => {
  it('shows the avatar URL', async () => {
    const client = await owner();
    const { receipt } = await uploadAvatar(client);
    const { username } = await prisma.user.findUniqueOrThrow({ where: { id: userId } });

    const res = await client.get(`/api/v1/public/users/${username}`);

    expect(res.body.data.avatarUrl).toContain(receipt.publicId);
  });
});
