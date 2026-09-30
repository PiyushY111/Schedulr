import type { Server } from 'node:http';

import { Redis } from 'ioredis';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { invalidateAvailability } from '@scheduler/cache';
import { createPrismaClient, fromIsoDate } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';
import { fromIsoUtc } from '@scheduler/scheduling';
import {
  createEventType,
  createOwner,
  createSchedule,
  flushTestRedis,
  truncateAll,
} from '@scheduler/testing';

import { authClient } from '../../../__tests__/auth-client';
import { appWith, testEnv } from '../../../__tests__/helpers';
import { fixedClock } from '../../../lib/clock';

const PASSWORD = 'violet-teapot-orbit-42';
/** Thursday 2026-10-01, a few days before the week asked for. */
const NOW = fromIsoUtc('2026-10-01T12:00:00Z');
const WEEK = 'from=2026-10-05&to=2026-10-11';

let prisma: PrismaClient;
let redis: Redis;
let ownerId: string;
let scheduleId: string;
let username: string;
let slug: string;
let server: Server;
let nextIp = 1;

const app = () => appWith({ env: testEnv(), prisma, redis, clock: fixedClock(NOW) });

/** Anonymous GET from a fresh client IP (each test gets its own rate-limit bucket). */
let ip = '198.51.100.1';
const get = (path: string) => request(server).get(path).set('X-Forwarded-For', ip);
const slots = (query: string, event = slug, user = username) =>
  get(`/api/v1/public/${user}/${event}/slots?${query}`);

beforeAll(async () => {
  prisma = createPrismaClient({ url: inject('databaseUrl') });
  redis = new Redis(inject('redisUrl'));
  await truncateAll(prisma);
  const { user } = await createOwner(prisma, { password: PASSWORD });
  ({ id: ownerId, username } = user);
  const schedule = await createSchedule(prisma, ownerId, {
    isDefault: true,
    timeZone: 'America/New_York',
    rules: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, startMinute: 540, endMinute: 1020 })),
  });
  scheduleId = schedule.id;
  ({ slug } = await createEventType(prisma, ownerId, {
    durations: [30, 60],
    defaultDuration: 30,
    settings: { minNoticeMin: 0, windowType: 'INDEFINITE', windowRollingDays: null },
  }));
  server = app().listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
});

afterAll(async () => {
  server.close();
  await prisma.$disconnect();
  await redis.quit();
});

beforeEach(async () => {
  await flushTestRedis(redis);
  ip = `198.51.100.${String((nextIp += 1))}`;
});

afterEach(async () => {
  await prisma.dateOverride.deleteMany();
});

const instants = (body: { data: { days: { slots: { start: string }[] }[] } }) =>
  body.data.days.flatMap((day) => day.slots.map((slot) => slot.start));

describe('GET /public/:username/:eventSlug/slots', () => {
  it('groups the same instants by the invitee zone', async () => {
    const newYork = await slots(`${WEEK}&tz=America/New_York`);
    const kolkata = await slots(`${WEEK}&tz=Asia/Kolkata`);

    expect(newYork.status).toBe(200);
    expect(newYork.headers['cache-control']).toBe('no-store');
    expect(newYork.body.data).toMatchObject({ timeZone: 'America/New_York', duration: 30 });
    expect(newYork.body.data.days.map((d: { date: string }) => d.date)).toEqual([
      '2026-10-05',
      '2026-10-06',
      '2026-10-07',
      '2026-10-08',
      '2026-10-09',
    ]);
    expect(instants(newYork.body)).toHaveLength(5 * 16);
    expect(instants(newYork.body)[0]).toBe('2026-10-05T13:00:00Z');
    // Kolkata's week starts 10.5 h earlier and each New York day spans two Kolkata dates.
    expect(kolkata.body.data.days.map((d: { date: string }) => d.date)).toContain('2026-10-10');
    expect(instants(kolkata.body).every((s) => instants(newYork.body).includes(s))).toBe(true);
  });

  it('offers another listed duration', async () => {
    const res = await slots(`${WEEK}&tz=America/New_York&duration=60`);

    expect(res.body.data.duration).toBe(60);
    expect(res.body.data.days[0].slots[0]).toEqual({
      start: '2026-10-05T13:00:00Z',
      end: '2026-10-05T14:00:00Z',
    });
  });

  it.each([
    ['a 46-day span', 'from=2026-10-05&to=2026-11-20&tz=UTC', 'to'],
    ['from after to', 'from=2026-10-11&to=2026-10-05&tz=UTC', 'to'],
    ['an unknown zone', `${WEEK}&tz=Mars/Base`, 'tz'],
    ['a wrongly cased zone', `${WEEK}&tz=asia/kolkata`, 'tz'],
    ['a malformed date', 'from=2026-02-30&to=2026-03-02&tz=UTC', 'from'],
  ])('refuses %s with 400', async (_name, query, field) => {
    const res = await slots(query);

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
    expect(res.body.error.details.query.fieldErrors).toHaveProperty(field);
  });

  it('refuses a duration the event does not offer', async () => {
    const res = await slots(`${WEEK}&tz=UTC&duration=45`);

    expect(res.status).toBe(400);
    expect(res.body.error.details.query.fieldErrors).toHaveProperty('duration');
  });

  it('answers unknown users, unknown slugs and inactive events with the same 404', async () => {
    const inactive = await createEventType(prisma, ownerId, { active: false });

    const responses = await Promise.all([
      slots(`${WEEK}&tz=UTC`, slug, 'nobody-here'),
      slots(`${WEEK}&tz=UTC`, 'no-such-event'),
      slots(`${WEEK}&tz=UTC`, inactive.slug),
    ]);

    for (const res of responses) {
      expect(res.status).toBe(404);
      expect(res.body.error).toMatchObject({ code: 'NOT_FOUND', message: 'Not found' });
    }
    await prisma.eventType.delete({ where: { id: inactive.id } });
  });

  it('serves a secret event by its direct link', async () => {
    const secret = await createEventType(prisma, ownerId, {
      visibility: 'SECRET',
      settings: { minNoticeMin: 0, windowType: 'INDEFINITE', windowRollingDays: null },
    });

    const res = await slots(`${WEEK}&tz=UTC`, secret.slug);

    expect(res.status).toBe(200);
    await prisma.eventType.delete({ where: { id: secret.id } });
  });

  it('caches per owner version: MISS, HIT, then MISS with fresh data after invalidation', async () => {
    const first = await slots(`${WEEK}&tz=America/New_York`);
    const second = await slots(`${WEEK}&tz=America/New_York`);
    await prisma.dateOverride.create({
      data: { scheduleId, date: fromIsoDate('2026-10-07'), unavailable: true, ranges: [] },
    });
    const stale = await slots(`${WEEK}&tz=America/New_York`);
    await invalidateAvailability(redis, ownerId);
    const fresh = await slots(`${WEEK}&tz=America/New_York`);

    expect([first, second, stale, fresh].map((r) => r.headers['x-cache'])).toEqual([
      'MISS',
      'HIT',
      'HIT',
      'MISS',
    ]);
    expect(second.body).toEqual(first.body);
    const dates = (res: typeof fresh): string[] =>
      (res.body as { data: { days: { date: string }[] } }).data.days.map((d) => d.date);
    expect(dates(stale)).toContain('2026-10-07');
    expect(dates(fresh)).not.toContain('2026-10-07');
  });

  it('a schedule change through the Phase 3 API makes the next call a MISS', async () => {
    const owner = await authClient(app(), ip);
    await owner.post('/api/v1/auth/login', {
      email: (await prisma.user.findUniqueOrThrow({ where: { id: ownerId } })).email,
      password: PASSWORD,
    });
    const warm = await slots(`${WEEK}&tz=America/New_York`);
    const hit = await slots(`${WEEK}&tz=America/New_York`);

    const saved = await owner.put(`/api/v1/schedules/${scheduleId}/rules`, {
      rules: [1, 2, 3, 4].map((weekday) => ({ weekday, startMinute: 540, endMinute: 1020 })),
    });
    const after = await slots(`${WEEK}&tz=America/New_York`);
    const cached = await slots(`${WEEK}&tz=America/New_York`);

    expect([warm.headers['x-cache'], hit.headers['x-cache']]).toEqual(['MISS', 'HIT']);
    expect(saved.status).toBe(200);
    expect(after.headers['x-cache']).toBe('MISS');
    expect(cached.headers['x-cache']).toBe('HIT');
    expect(after.body.data.days.map((d: { date: string }) => d.date)).not.toContain('2026-10-09');
    await owner.put(`/api/v1/schedules/${scheduleId}/rules`, {
      rules: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, startMinute: 540, endMinute: 1020 })),
    });
  });

  it('limits one IP to 60 requests a minute, then 429 with Retry-After', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 60; i += 1) statuses.push((await slots(`${WEEK}&tz=UTC`)).status);

    const limited = await slots(`${WEEK}&tz=UTC`);

    expect(statuses.every((status) => status === 200)).toBe(true);
    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe('RATE_LIMITED');
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('reports the response time outside production', async () => {
    const res = await slots(`${WEEK}&tz=UTC`);

    expect(res.headers['x-response-time']).toMatch(/^\d+(\.\d+)?ms$/);
  });
});

describe('GET /availability/preview (owner)', () => {
  it('is 401 without a session', async () => {
    const res = await get(`/api/v1/availability/preview?eventTypeId=${ownerId}&${WEEK}&tz=UTC`);

    expect(res.status).toBe(401);
  });

  it('bypasses the cache and also previews an inactive event', async () => {
    const inactive = await createEventType(prisma, ownerId, {
      active: false,
      settings: { minNoticeMin: 0, windowType: 'INDEFINITE', windowRollingDays: null },
    });
    const owner = await authClient(app(), ip);
    await owner.post('/api/v1/auth/login', {
      email: (await prisma.user.findUniqueOrThrow({ where: { id: ownerId } })).email,
      password: PASSWORD,
    });

    const res = await owner.get(
      `/api/v1/availability/preview?eventTypeId=${inactive.id}&${WEEK}&tz=America/New_York`,
    );

    expect(res.status).toBe(200);
    expect(res.headers['x-cache']).toBeUndefined();
    expect(instants(res.body)).toHaveLength(5 * 16);
    await prisma.eventType.delete({ where: { id: inactive.id } });
  });
});
