import { Redis } from 'ioredis';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';
import { createOwner, flushTestRedis, truncateAll } from '@scheduler/testing';

import { authClient } from '../../../__tests__/auth-client';
import type { AuthClient } from '../../../__tests__/auth-client';
import { appWith, testEnv } from '../../../__tests__/helpers';
import { createFakeMedia } from '../../../lib/media/fake-media';
import type { FakeMedia } from '../../../lib/media/fake-media';
import { CSRF_HEADER } from '../../../middleware/csrf';

const EMAIL = 'jane@example.com';
const PASSWORD = 'violet-teapot-orbit-42';
const PREFIX = 'test/avatars';
const IP = '203.0.113.10';
const API_URL = 'http://localhost:3100';
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

let prisma: PrismaClient;
let redis: Redis;
let media: FakeMedia;
let userId: string;
let png: Buffer;
const app = () =>
  appWith({
    env: testEnv({ STORAGE_AVATAR_PREFIX: PREFIX, API_PUBLIC_URL: API_URL }),
    prisma,
    redis,
    media,
  });

beforeAll(async () => {
  prisma = createPrismaClient({ url: inject('databaseUrl') });
  redis = new Redis(inject('redisUrl'));
  png = await sharp({
    create: { width: 800, height: 600, channels: 3, background: { r: 10, g: 120, b: 200 } },
  })
    .png()
    .toBuffer();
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

const upload = (client: AuthClient, body: Buffer = png, type = 'image/png') =>
  client.agent
    .put('/api/v1/me/avatar')
    .set('X-Forwarded-For', IP)
    .set(CSRF_HEADER, client.csrfToken)
    .set('Content-Type', type)
    .send(body);

const storedId = async () =>
  (await prisma.user.findUniqueOrThrow({ where: { id: userId } })).avatarPublicId;

describe('PUT /me/avatar', () => {
  it('stores a re-encoded 512×512 WebP under my id and returns its URL', async () => {
    const client = await owner();

    const res = await upload(client);

    expect(res.status).toBe(200);
    const avatarId = await storedId();
    expect(avatarId).toMatch(new RegExp(`^${userId}/${UUID}\\.webp$`));
    expect(res.body.data.me.avatarUrl).toBe(`${API_URL}/api/v1/public/avatars/${String(avatarId)}`);
    const stored = media.files.get(`${PREFIX}/${String(avatarId)}`);
    expect(stored?.contentType).toBe('image/webp');
    expect(await sharp(stored?.body).metadata()).toMatchObject({
      format: 'webp',
      width: 512,
      height: 512,
    });
  });

  it('replaces the previous avatar and deletes it from storage', async () => {
    const client = await owner();
    await upload(client);
    const first = await storedId();

    await upload(client);

    expect(await storedId()).not.toBe(first);
    expect(media.destroyed).toEqual([`${PREFIX}/${String(first)}`]);
  });

  it.each([
    ['a non-image', Buffer.from('<svg onload="alert(1)"/>'), 'image/png'],
    ['a GIF content type', Buffer.from('GIF89a'), 'image/gif'],
    ['a JSON body', Buffer.from('{}'), 'application/json'],
  ])('refuses %s and stores nothing', async (_label, body, type) => {
    const client = await owner();

    const res = await upload(client, body, type);

    expect([400, 415]).toContain(res.status);
    expect(res.body.error.code).toBe('UNSUPPORTED_MEDIA');
    expect(media.files.size).toBe(0);
    expect(await storedId()).toBeNull();
  });

  it('refuses a body over 5 MB with 413', async () => {
    const client = await owner();

    const res = await upload(client, Buffer.alloc(5 * 1024 * 1024 + 1));

    expect(res.status).toBe(413);
    expect(media.files.size).toBe(0);
  });

  it('answers 503 and keeps the old avatar when storage is down', async () => {
    const client = await owner();
    await upload(client);
    const first = await storedId();
    media.failNextPut();

    const res = await upload(client);

    expect(res.status).toBe(503);
    expect(await storedId()).toBe(first);
  });

  it('needs the CSRF token', async () => {
    const client = await owner();

    const res = await client.agent
      .put('/api/v1/me/avatar')
      .set('X-Forwarded-For', IP)
      .set('Content-Type', 'image/png')
      .send(png);

    expect(res.status).toBe(403);
  });

  it('is limited to 10 per hour', async () => {
    const client = await owner();
    for (let i = 0; i < 10; i += 1) await upload(client, Buffer.from('x'));

    expect((await upload(client)).status).toBe(429);
  });
});

describe('GET /public/avatars/:userId/:file', () => {
  it('serves the stored image to anyone, cacheable for good', async () => {
    const client = await owner();
    await upload(client);
    const anonymous = await authClient(app(), '198.51.100.7');

    const res = await anonymous.get(`/api/v1/public/avatars/${String(await storedId())}`);

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('image/webp');
    expect(res.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect((await sharp(res.body as Buffer).metadata()).format).toBe('webp');
  });

  it.each([
    [
      'an unknown avatar',
      `${'0'.repeat(8)}-0000-4000-8000-${'0'.repeat(12)}/${'1'.repeat(8)}-1111-4111-8111-${'1'.repeat(12)}.webp`,
    ],
    ['a path trick', '..%2F..%2Fsecrets/x.webp'],
    ['a non-avatar file name', `${'0'.repeat(8)}-0000-4000-8000-${'0'.repeat(12)}/index.html`],
  ])('answers 404 for %s', async (_label, id) => {
    const anonymous = await authClient(app(), '198.51.100.7');

    const res = await anonymous.get(`/api/v1/public/avatars/${id}`);

    expect(res.status).toBe(404);
  });
});

describe('DELETE /me/avatar', () => {
  it('deletes the avatar from storage and clears it', async () => {
    const client = await owner();
    await upload(client);
    const avatarId = await storedId();

    const res = await client.delete('/api/v1/me/avatar');

    expect(res.status).toBe(200);
    expect(res.body.data.me.avatarUrl).toBeNull();
    expect(media.destroyed).toEqual([`${PREFIX}/${String(avatarId)}`]);
  });

  it('keeps the avatar (503) when storage cannot delete it, so nothing stays stored unreferenced', async () => {
    const client = await owner();
    await upload(client);
    const avatarId = await storedId();
    media.failNextDestroy();

    const res = await client.delete('/api/v1/me/avatar');

    expect(res.status).toBe(503);
    expect(await storedId()).toBe(avatarId);
  });

  it('is fine without an avatar', async () => {
    const client = await owner();

    expect((await client.delete('/api/v1/me/avatar')).status).toBe(200);
    expect(media.destroyed).toEqual([]);
  });

  it('clears an avatar from an earlier provider without touching storage', async () => {
    const client = await owner();
    await prisma.user.update({
      where: { id: userId },
      data: { avatarPublicId: 'scheduler/avatars/old/abc', avatarVersion: 1 },
    });

    const res = await client.delete('/api/v1/me/avatar');

    expect(res.status).toBe(200);
    expect(media.destroyed).toEqual([]);
  });
});

describe('public profile', () => {
  it('shows the avatar URL', async () => {
    const client = await owner();
    await upload(client);
    const { username } = await prisma.user.findUniqueOrThrow({ where: { id: userId } });

    const res = await client.get(`/api/v1/public/users/${username}`);

    expect(res.body.data.avatarUrl).toContain(String(await storedId()));
  });
});
