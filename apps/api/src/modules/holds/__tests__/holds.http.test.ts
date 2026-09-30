import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';

import { Redis } from 'ioredis';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';
import { fromIsoUtc } from '@scheduler/scheduling';
import {
  createEventType,
  createOwner,
  createSchedule,
  flushTestRedis,
  truncateAll,
} from '@scheduler/testing';

import { appWith, testEnv } from '../../../__tests__/helpers';
import { fixedClock } from '../../../lib/clock';

/** Thursday 2026-10-01; the slots asked for are on Monday 10-05 (UTC host, 09–17). */
const NOW = fromIsoUtc('2026-10-01T12:00:00Z');
const TEN = '2026-10-05T10:00:00Z';
const ELEVEN = '2026-10-05T11:00:00Z';

let prisma: PrismaClient;
let redis: Redis;
let username: string;
let slug: string;
let server: Server;
let shortServer: Server;
let ipCount = 0;
let ip = '';

const listen = async (ttlSec: string) => {
  const app = appWith({
    env: testEnv({ SLOT_HOLD_TTL_SEC: ttlSec }),
    prisma,
    redis,
    clock: fixedClock(NOW),
  });
  const listening = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => listening.once('listening', resolve));
  return listening;
};

const hold = (session: string | undefined, startUtc = TEN, target = server) => {
  const call = request(target).post('/api/v1/public/holds').set('X-Forwarded-For', ip);
  return (session === undefined ? call : call.set('X-Hold-Session', session)).send({
    username,
    eventSlug: slug,
    startUtc,
    durationMin: 30,
  });
};

const starts = async (session?: string, target = server): Promise<string[]> => {
  const call = request(target)
    .get(`/api/v1/public/${username}/${slug}/slots?from=2026-10-05&to=2026-10-05&tz=UTC`)
    .set('X-Forwarded-For', ip);
  const res = await (session === undefined ? call : call.set('X-Hold-Session', session));
  expect(res.status).toBe(200);
  return (res.body as { data: { days: { slots: { start: string }[] }[] } }).data.days.flatMap((d) =>
    d.slots.map((s) => s.start),
  );
};

beforeAll(async () => {
  prisma = createPrismaClient({ url: inject('databaseUrl') });
  redis = new Redis(inject('redisUrl'));
  await truncateAll(prisma);
  const { user } = await createOwner(prisma);
  username = user.username;
  await createSchedule(prisma, user.id, {
    isDefault: true,
    rules: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, startMinute: 540, endMinute: 1020 })),
  });
  ({ slug } = await createEventType(prisma, user.id, {
    settings: { minNoticeMin: 0, windowType: 'INDEFINITE', windowRollingDays: null },
  }));
  server = await listen('300');
  shortServer = await listen('1');
});

afterAll(async () => {
  server.close();
  shortServer.close();
  await prisma.$disconnect();
  await redis.quit();
});

beforeEach(async () => {
  await flushTestRedis(redis);
  ipCount += 1;
  ip = `198.51.100.${String(ipCount)}`;
});

describe('POST /public/holds', () => {
  it('hides the slot from other visitors but not from the holder', async () => {
    const [a, b] = [randomUUID(), randomUUID()];

    const res = await hold(a);

    expect(res.status).toBe(201);
    expect(res.body.data).toEqual({
      holdId: expect.any(String),
      expiresAt: '2026-10-01T12:05:00Z',
    });
    expect(await starts(a)).toContain(TEN);
    expect(await starts(b)).not.toContain(TEN);
    expect(await starts()).not.toContain(TEN);
    expect(await starts(b)).toContain(ELEVEN);
  });

  it('frees the slot once the hold expires', async () => {
    const [a, b] = [randomUUID(), randomUUID()];
    await hold(a, TEN, shortServer);
    expect(await starts(b, shortServer)).not.toContain(TEN);

    await new Promise((resolve) => setTimeout(resolve, 1200));

    expect(await starts(b, shortServer)).toContain(TEN);
  });

  it('keeps one hold per session: holding another slot releases the first', async () => {
    const [a, b] = [randomUUID(), randomUUID()];
    await hold(a, TEN);

    await hold(a, ELEVEN);

    const seen = await starts(b);
    expect(seen).toContain(TEN);
    expect(seen).not.toContain(ELEVEN);
  });

  it('gives a contested slot to exactly one of 10 concurrent sessions', async () => {
    const responses = await Promise.all(Array.from({ length: 10 }, () => hold(randomUUID())));

    const statuses = responses.map((r) => r.status).sort();
    const codes = responses
      .filter((r) => r.status === 409)
      .map((r) => (r.body as { error: { code: string } }).error.code);
    expect(statuses.filter((s) => s === 201)).toHaveLength(1);
    expect(codes).toEqual(Array.from({ length: 9 }, () => 'SLOT_HELD'));
  });

  it.each([
    ['a missing session header', undefined],
    ['a session that is not a v4 UUID', 'not-a-uuid'],
  ])('refuses %s with 400', async (_name, session) => {
    const res = await hold(session);

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
  });

  it('refuses a time that is not offered (409 SLOT_TAKEN) and a duration that is not listed', async () => {
    const outside = await hold(randomUUID(), '2026-10-05T20:00:00Z');
    const badDuration = await request(server)
      .post('/api/v1/public/holds')
      .set('X-Forwarded-For', ip)
      .set('X-Hold-Session', randomUUID())
      .send({ username, eventSlug: slug, startUtc: TEN, durationMin: 45 });

    expect(outside.status).toBe(409);
    expect(outside.body.error.code).toBe('SLOT_TAKEN');
    expect(badDuration.status).toBe(400);
  });

  it('answers 404 for an unknown event', async () => {
    const res = await request(server)
      .post('/api/v1/public/holds')
      .set('X-Forwarded-For', ip)
      .set('X-Hold-Session', randomUUID())
      .send({ username, eventSlug: 'nope', startUtc: TEN, durationMin: 30 });

    expect(res.status).toBe(404);
  });

  it('limits hold creation per IP', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 21; i += 1)
      statuses.push((await hold(randomUUID(), i % 2 === 0 ? TEN : ELEVEN)).status);

    expect(statuses.at(-1)).toBe(429);
  });
});

describe('DELETE /public/holds/:holdId', () => {
  it('releases a hold for its own session only', async () => {
    const [a, b] = [randomUUID(), randomUUID()];
    const { holdId } = (await hold(a)).body.data as { holdId: string };
    const del = (session: string) =>
      request(server)
        .delete(`/api/v1/public/holds/${holdId}`)
        .set('X-Forwarded-For', ip)
        .set('X-Hold-Session', session);

    const byOther = await del(b);
    expect(byOther.status).toBe(404);
    expect(await starts(b)).not.toContain(TEN);

    const byOwner = await del(a);
    expect(byOwner.status).toBe(204);
    expect(await starts(b)).toContain(TEN);
    expect((await del(a)).status).toBe(404);
  });
});
