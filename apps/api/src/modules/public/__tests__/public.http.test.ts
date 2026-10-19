import type { Server } from 'node:http';

import { Redis } from 'ioredis';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient, fromIsoDate } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';
import { addDays, localDateOf, parseLocalDate, parseZone } from '@scheduler/scheduling';
import {
  createEventType,
  createOwner,
  createQuestion,
  flushTestRedis,
  truncateAll,
} from '@scheduler/testing';

import { appWith, testEnv } from '../../../__tests__/helpers';
import { POLICIES } from '../../../lib/rate-limit/policies';

let prisma: PrismaClient;
let redis: Redis;
let server: Server;
let ownerId: string;
let ip = 0;

const get = (path: string, fromIp?: string) => {
  ip += 1;
  return request(server)
    .get(`/api/v1/public/${path}`)
    .set('X-Forwarded-For', fromIp ?? `198.51.100.${String(ip)}`);
};

beforeAll(async () => {
  prisma = createPrismaClient({ url: inject('databaseUrl') });
  redis = new Redis(inject('redisUrl'));
  const app = appWith({ env: testEnv({ PUBLIC_SLOTS_RATE_LIMIT_PER_MIN: '5' }), prisma, redis });
  server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
});

afterAll(async () => {
  server.close();
  await prisma.$disconnect();
  await redis.quit();
});

beforeEach(async () => {
  await truncateAll(prisma);
  await flushTestRedis(redis);
  ({
    user: { id: ownerId },
  } = await createOwner(prisma, {
    username: 'alice',
    name: 'Alice Doe',
    bio: 'Hi there',
    timeZone: 'Europe/London',
  }));
});

const FORBIDDEN_KEYS = [
  'email',
  'passwordHash',
  'hostId',
  'ownerId',
  'id',
  'bufferBeforeMin',
  'bufferAfterMin',
  'dailyLimit',
  'scheduleId',
  'position',
];

/** Every key anywhere in the body, except question ids (needed to answer them). */
function keysOf(value: unknown, path = ''): string[] {
  if (Array.isArray(value)) return value.flatMap((item) => keysOf(item, path));
  if (value === null || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([key, child]) => [
    path.endsWith('questions') && key === 'id' ? '' : key,
    ...keysOf(child, key),
  ]);
}

describe('GET /public/:username', () => {
  it('lists only live public events, in order, with the host profile', async () => {
    await createEventType(prisma, ownerId, {
      slug: 'second',
      title: 'Second',
      position: 1,
      locations: [{ kind: 'google_meet' }],
    });
    await createEventType(prisma, ownerId, { slug: 'first', title: 'First', position: 0 });
    await createEventType(prisma, ownerId, { slug: 'secret', visibility: 'SECRET', position: 2 });
    await createEventType(prisma, ownerId, { slug: 'off', active: false, position: 3 });
    await createEventType(prisma, ownerId, { slug: 'gone', deletedAt: new Date(), position: 4 });

    const res = await get('alice');

    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('public, max-age=30');
    expect(res.body.data).toMatchObject({
      username: 'alice',
      name: 'Alice Doe',
      bio: 'Hi there',
      avatarUrl: null,
      timeZone: 'Europe/London',
    });
    expect(res.body.data.events.map((e: { slug: string }) => e.slug)).toEqual(['first', 'second']);
    expect(res.body.data.events[1]).toEqual({
      slug: 'second',
      title: 'Second',
      description: null,
      durations: [30],
      defaultDuration: 30,
      color: '#2563eb',
      locationKinds: ['google_meet'],
    });
    expect(keysOf(res.body.data).filter((key) => FORBIDDEN_KEYS.includes(key))).toEqual([]);
  });

  it('resolves the username case-insensitively', async () => {
    expect((await get('Alice')).body.data.username).toBe('alice');
  });

  it('shows the vacation only while today (owner-local) is inside it', async () => {
    const today = localDateOf(Date.now(), parseZone('Europe/London'));
    const day = (offset: number) => fromIsoDate(addDays(parseLocalDate(today), offset));
    expect((await get('alice')).body.data.vacation).toBeNull();

    await prisma.vacationPeriod.create({
      data: { ownerId, startDate: day(2), endDate: day(4), message: 'Later' },
    });
    expect((await get('alice')).body.data.vacation).toBeNull();

    await prisma.vacationPeriod.create({
      data: { ownerId, startDate: day(-1), endDate: day(0), message: 'Hiking' },
    });
    expect((await get('alice')).body.data.vacation).toEqual({ until: today, message: 'Hiking' });
  });
});

describe('GET /public/:username/:eventSlug', () => {
  it('returns the event, its questions and booking options, nothing private', async () => {
    const eventType = await createEventType(prisma, ownerId, {
      slug: 'intro',
      title: 'Intro',
      durations: [15, 30],
      defaultDuration: 15,
      settings: {
        allowGuests: true,
        maxGuests: 3,
        minNoticeMin: 120,
        timeZoneMode: 'FIXED',
        fixedTimeZone: 'Asia/Kolkata',
        bufferBeforeMin: 15,
        redirectUrl: 'https://example.com/thanks',
      },
    });
    const question = await createQuestion(prisma, eventType.id, {
      type: 'SINGLE_SELECT',
      label: 'Colour',
      options: ['Red'],
      required: true,
    });
    await createQuestion(prisma, eventType.id, { label: 'Removed', active: false });

    const res = await get('alice/intro');

    expect(res.body.data).toEqual({
      vacation: null,
      host: {
        username: 'alice',
        name: 'Alice Doe',
        bio: 'Hi there',
        avatarUrl: null,
        timeZone: 'Europe/London',
      },
      event: {
        slug: 'intro',
        title: 'Intro',
        description: null,
        durations: [15, 30],
        defaultDuration: 15,
        color: '#2563eb',
        locationKinds: [],
        questions: [
          {
            id: question.id,
            type: 'SINGLE_SELECT',
            label: 'Colour',
            helpText: null,
            options: ['Red'],
            required: true,
          },
        ],
        allowGuests: true,
        maxGuests: 3,
        timeZone: { mode: 'FIXED', zone: 'Asia/Kolkata' },
        minNoticeMin: 120,
        window: { type: 'ROLLING', days: 60, businessDays: false },
        redirectUrl: 'https://example.com/thanks',
        seats: null,
        requiresApproval: false,
        recurring: { enabled: false, allowedFreqs: ['WEEKLY'], maxCount: 6 },
        waitlist: false,
      },
    });
    expect(keysOf(res.body.data).filter((key) => FORBIDDEN_KEYS.includes(key))).toEqual([]);
  });

  it('reaches a secret event by its link', async () => {
    await createEventType(prisma, ownerId, { slug: 'vip', visibility: 'SECRET' });

    expect((await get('alice/vip')).status).toBe(200);
  });
});

describe('unverified accounts (multi-user)', () => {
  it('keep their page, events and times hidden (404) until the email is verified', async () => {
    const { user } = await createOwner(prisma, { username: 'newbie', emailVerifiedAt: null });
    await createEventType(prisma, user.id, { slug: 'chat', title: 'Chat' });

    const statuses = await Promise.all(
      [
        'newbie',
        'newbie/chat',
        'newbie/chat/slots?from=2026-10-05&to=2026-10-05&tz=UTC',
        'users/newbie',
      ].map(async (path) => (await get(path)).status),
    );

    expect(statuses).toEqual([404, 404, 404, 404]);
    await prisma.user.update({ where: { id: user.id }, data: { emailVerifiedAt: new Date() } });
    expect((await get('newbie')).status).toBe(200);
  });
});

describe('misses', () => {
  it('answers the same 404 for unknown users, reserved names and unknown, inactive or deleted events', async () => {
    await createEventType(prisma, ownerId, { slug: 'off', active: false });
    await createEventType(prisma, ownerId, { slug: 'gone', deletedAt: new Date() });

    const bodies = await Promise.all(
      ['nobody', 'admin', 'alice/nope', 'alice/off', 'alice/gone', 'nobody/intro'].map((path) =>
        get(path),
      ),
    );

    expect(bodies.map((res) => res.status)).toEqual([404, 404, 404, 404, 404, 404]);
    expect(
      new Set(bodies.map((res) => JSON.stringify({ ...res.body.error, requestId: undefined }))),
    ).toHaveLength(1);
  });

  it('limits requests per IP (429 RATE_LIMITED)', async () => {
    // The profile has its own policy (Phase 8 M1); PUBLIC_SLOTS_RATE_LIMIT_PER_MIN covers slots only.
    const { limit } = POLICIES.publicProfileIp;
    const statuses = new Set<number>();
    for (let i = 0; i < limit; i += 1) statuses.add((await get('alice', '203.0.113.99')).status);

    expect([...statuses]).toEqual([200]);
    const limited = await get('alice', '203.0.113.99');
    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe('RATE_LIMITED');
  });
});
