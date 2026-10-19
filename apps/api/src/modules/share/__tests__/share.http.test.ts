import { Redis } from 'ioredis';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { EventType, PrismaClient } from '@scheduler/db';
import { createEventType, createOwner, flushTestRedis, truncateAll } from '@scheduler/testing';

import { appWith, testEnv } from '../../../__tests__/helpers';
import { createFakeMedia } from '../../../lib/media/fake-media';
import { ogHashOf } from '../og-image.service';

/** Phase 12 M5 over HTTP: share assets are public, cached, and never describe secret events. */
let prisma: PrismaClient;
let redis: Redis;
let username: string;
let intro: EventType;
let secret: EventType;
const media = createFakeMedia();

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
  const { user } = await createOwner(prisma, { name: 'Priya Shah' });
  ({ username } = user);
  intro = await createEventType(prisma, user.id, {
    title: 'Intro call',
    slug: 'intro',
    description: 'A first chat.',
    durations: [30, 60],
    defaultDuration: 30,
  });
  secret = await createEventType(prisma, user.id, {
    title: 'Board review',
    slug: 'board',
    visibility: 'SECRET',
  });
});

describe('meta.json', () => {
  it('describes a listed event, with an image named by its content hash', async () => {
    const res = await request(app()).get(`/api/v1/public/${username}/intro/meta.json`).expect(200);

    expect(res.headers['cache-control']).toBe('public, max-age=600');
    expect(res.body.data).toMatchObject({
      title: 'Intro call · Priya Shah',
      description: 'A first chat.',
      url: `http://localhost:5173/${username}/intro`,
      noindex: false,
    });
    expect(res.body.data.image).toMatch(
      new RegExp(
        `^http://localhost:3000/api/v1/public/${username}/intro/og\\.png\\?v=[0-9a-f]{32}$`,
      ),
    );
  });

  it('never names a secret event, and says noindex', async () => {
    const res = await request(app()).get(`/api/v1/public/${username}/board/meta.json`).expect(200);

    expect(res.body.data).toMatchObject({ title: 'Book a time', image: null, noindex: true });
    expect(JSON.stringify(res.body)).not.toContain('Board review');
  });

  it('answers generic meta for an unknown or inactive event (no 404 to probe with)', async () => {
    await prisma.eventType.update({ where: { id: intro.id }, data: { active: false } });

    const inactive = await request(app())
      .get(`/api/v1/public/${username}/intro/meta.json`)
      .expect(200);
    const missing = await request(app())
      .get(`/api/v1/public/${username}/nope/meta.json`)
      .expect(200);

    expect(inactive.body.data).toMatchObject({ title: 'Book a time', noindex: true });
    expect(missing.body.data).toMatchObject({ title: 'Book a time', noindex: true });
  });

  it('describes a profile', async () => {
    const res = await request(app()).get(`/api/v1/public/${username}/meta.json`).expect(200);

    expect(res.body.data).toMatchObject({ title: 'Priya Shah · Book a time', noindex: false });
  });
});

describe('og.png', () => {
  it('serves a PNG, cached for good when named by its hash', async () => {
    const meta = await request(app()).get(`/api/v1/public/${username}/intro/meta.json`);
    const path =
      new URL(meta.body.data.image as string).pathname +
      new URL(meta.body.data.image as string).search;

    const res = await request(app()).get(path).expect(200);

    expect(res.headers['content-type']).toBe('image/png');
    expect(res.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(media.files.size).toBeGreaterThan(0);
  }, 20_000);

  it('gives a secret event the generic card, never one with its title', async () => {
    await request(app()).get(`/api/v1/public/${username}/board/og.png`).expect(200);

    const generic = ogHashOf({
      heading: 'Book a time',
      kicker: 'Priya Shah',
      facts: [],
      initials: 'PS',
    });
    expect(media.files.has(`og/${generic}.png`)).toBe(true);
    expect(
      media.files.has(
        `og/${ogHashOf({ heading: secret.title, kicker: 'Priya Shah', facts: ['30 min'], initials: 'PS' })}.png`,
      ),
    ).toBe(false);
  }, 20_000);
});

describe('qr.svg / qr.png', () => {
  it('encodes the booking link and is cached for a day', async () => {
    const res = await request(app()).get(`/api/v1/public/${username}/intro/qr.svg`).expect(200);

    expect(res.headers['content-type']).toContain('image/svg+xml');
    expect(res.headers['cache-control']).toBe('public, max-age=86400');
    expect(String(res.body as Buffer)).toContain('<svg');
  });

  it('is a 404 for an unknown event', async () => {
    await request(app()).get(`/api/v1/public/${username}/nope/qr.png`).expect(404);
  });

  it('does not shadow the event page', async () => {
    await request(app()).get(`/api/v1/public/${username}/intro`).expect(200);
  });
});
