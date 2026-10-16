import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';

import { Redis } from 'ioredis';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { EventType, PrismaClient } from '@scheduler/db';
import { fromIsoUtc, MINUTE_MS, toIsoUtc } from '@scheduler/scheduling';
import {
  createEventType,
  createOwner,
  createSchedule,
  flushTestRedis,
  truncateAll,
} from '@scheduler/testing';

import { appWith, testEnv } from '../../../__tests__/helpers';
import { fixedClock } from '../../../lib/clock';

/**
 * Phase 9 M5: count-based rules are not protected by the exclusion constraint, so the booking
 * transaction re-checks them under the host lock. 20 invitees race for 20 different slots of
 * one day under "max 3 meetings per day": exactly 3 win.
 */
const NOW = fromIsoUtc('2026-10-01T12:00:00Z');
const DAY_START = fromIsoUtc('2026-10-05T08:00:00Z'); // Monday, UTC host 08:00–18:00
const PARALLEL = 20;
const LIMIT = 3;
const POOL_SIZE = 25;

let prisma: PrismaClient;
let redis: Redis;
let server: Server;
let hostId: string;
let username: string;
let intro: EventType;

const OPEN = { minNoticeMin: 0, windowType: 'INDEFINITE' as const, windowRollingDays: null };

const book = (index: number) =>
  request(server)
    .post(`/api/v1/public/bookings/${username}/${intro.slug}`)
    .set('X-Forwarded-For', `198.51.100.${String(index + 1)}`)
    .set('Idempotency-Key', randomUUID())
    .set('X-Hold-Session', randomUUID())
    .send({
      startUtc: toIsoUtc(DAY_START + index * 30 * MINUTE_MS),
      durationMin: 30,
      timeZone: 'UTC',
      form: { name: `Invitee ${String(index)}`, email: `p${String(index)}@test.dev` },
    });

beforeAll(async () => {
  prisma = createPrismaClient({ url: inject('databaseUrl'), maxConnections: POOL_SIZE });
  redis = new Redis(inject('redisUrl'));
  const app = appWith({ env: testEnv(), prisma, redis, clock: fixedClock(NOW) });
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
  const { user } = await createOwner(prisma, { name: 'Rules Host', timeZone: 'UTC' });
  ({ id: hostId, username } = user);
  await createSchedule(prisma, hostId, {
    isDefault: true,
    timeZone: 'UTC',
    rules: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, startMinute: 480, endMinute: 1080 })),
  });
  intro = await createEventType(prisma, hostId, {
    title: 'Intro call',
    durations: [30],
    defaultDuration: 30,
    settings: OPEN,
  });
  await prisma.globalRule.create({
    data: { ownerId: hostId, type: 'MAX_MEETINGS_PER_DAY', config: { limit: LIMIT } },
  });
});

describe('global rules under concurrency (real database)', () => {
  it(`max ${String(LIMIT)}/day with ${String(PARALLEL)} parallel bookings → exactly ${String(LIMIT)}`, async () => {
    const responses = await Promise.all(Array.from({ length: PARALLEL }, (_, i) => book(i)));

    const created = responses.filter((res) => res.status === 201);
    const refused = responses.filter(
      (res) =>
        res.status === 409 &&
        res.body.error.code === 'BOOKING_LIMIT_REACHED' &&
        res.body.error.details.reason === 'GLOBAL_RULE' &&
        res.body.error.details.rule === 'MAX_MEETINGS_PER_DAY',
    );
    expect(created).toHaveLength(LIMIT);
    expect(refused).toHaveLength(PARALLEL - LIMIT);
    expect(
      await prisma.booking.count({ where: { hostId, status: { in: ['CONFIRMED', 'PENDING'] } } }),
    ).toBe(LIMIT);
  });

  it('offers alternatives that satisfy the rule (another day)', async () => {
    await Promise.all(Array.from({ length: LIMIT }, (_, i) => book(i)));

    const refused = await book(LIMIT);

    expect(refused.status).toBe(409);
    const next = refused.body.error.details.nextSlots as { startUtc: string }[];
    expect(next.length).toBeGreaterThan(0);
    expect(next.every((slot) => !slot.startUtc.startsWith('2026-10-05'))).toBe(true);
  });
});
