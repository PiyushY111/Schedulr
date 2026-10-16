import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { availabilityVersionKey } from '@scheduler/cache';
import { createPrismaClient } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';
import { fromIsoUtc } from '@scheduler/scheduling';
import {
  createBooking,
  createEventType,
  createOwner,
  createSchedule,
  flushTestRedis,
  truncateAll,
} from '@scheduler/testing';

import { authClient } from '../../../__tests__/auth-client';
import type { AuthClient } from '../../../__tests__/auth-client';
import { appWith, testEnv } from '../../../__tests__/helpers';
import { fixedClock } from '../../../lib/clock';

/** Phase 9 M6 over HTTP: CRUD, overlap 409, past ranges, bookings kept, slots closed. */
const EMAIL = 'vacations@example.com';
const PASSWORD = 'violet-teapot-orbit-42';
const BASE = '/api/v1/vacations';
/** Thursday 2026-10-01 12:00 UTC. */
const NOW = fromIsoUtc('2026-10-01T12:00:00Z');

let prisma: PrismaClient;
let redis: Redis;
let ownerId: string;
let username: string;
let slug: string;
let eventTypeId: string;
let client: AuthClient;
const app = () => appWith({ env: testEnv(), prisma, redis, clock: fixedClock(NOW) });

beforeAll(async () => {
  prisma = createPrismaClient({ url: inject('databaseUrl') });
  redis = new Redis(inject('redisUrl'));
  await truncateAll(prisma);
  await flushTestRedis(redis);
  const { user } = await createOwner(prisma, { email: EMAIL, password: PASSWORD });
  ({ id: ownerId, username } = user);
  await createSchedule(prisma, ownerId, {
    isDefault: true,
    timeZone: 'UTC',
    rules: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, startMinute: 540, endMinute: 1020 })),
  });
  ({ slug, id: eventTypeId } = await createEventType(prisma, ownerId, {
    settings: { minNoticeMin: 0, windowType: 'INDEFINITE', windowRollingDays: null },
  }));
  client = await authClient(app());
  await client.post('/api/v1/auth/login', { email: EMAIL, password: PASSWORD });
});

afterAll(async () => {
  await prisma.$disconnect();
  await redis.quit();
});

beforeEach(async () => {
  await prisma.vacationPeriod.deleteMany();
  await prisma.booking.deleteMany();
  await flushTestRedis(redis);
});

const slotDates = async (from: string, to: string) => {
  const res = await client.get(
    `/api/v1/public/${username}/${slug}/slots?from=${from}&to=${to}&tz=UTC&duration=30`,
  );
  return (res.body.data.days as { date: string; slots: unknown[] }[])
    .filter((day) => day.slots.length > 0)
    .map((day) => day.date);
};

describe('vacations API', () => {
  it('round-trips a vacation and deletes it', async () => {
    const created = await client.post(BASE, {
      startDate: '2026-10-12',
      endDate: '2026-10-16',
      message: '  Off hiking  ',
    });

    expect(created.status).toBe(201);
    expect(created.body.data).toEqual({
      vacation: {
        id: expect.any(String),
        startDate: '2026-10-12',
        endDate: '2026-10-16',
        message: 'Off hiking',
      },
      bookingsInRange: [],
    });
    expect(await redis.get(availabilityVersionKey(ownerId))).not.toBeNull();
    expect((await client.get(BASE)).body.data).toEqual([created.body.data.vacation]);

    const removed = await client.delete(`${BASE}/${String(created.body.data.vacation.id)}`);

    expect(removed.status).toBe(204);
    expect((await client.get(BASE)).body.data).toEqual([]);
    expect((await client.delete(`${BASE}/${String(created.body.data.vacation.id)}`)).status).toBe(
      404,
    );
  });

  it('refuses an overlapping vacation with 409 CONFLICT', async () => {
    await client.post(BASE, { startDate: '2026-10-12', endDate: '2026-10-16' });

    const res = await client.post(BASE, { startDate: '2026-10-16', endDate: '2026-10-20' });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CONFLICT');
  });

  it('refuses a range that is already over, and a message over 280 characters', async () => {
    const past = await client.post(BASE, { startDate: '2026-09-01', endDate: '2026-09-30' });
    const long = await client.post(BASE, {
      startDate: '2026-10-12',
      endDate: '2026-10-16',
      message: 'x'.repeat(281),
    });

    expect(past.status).toBe(400);
    expect(long.status).toBe(400);
  });

  it('keeps bookings inside the new range and lists them', async () => {
    const booking = await createBooking(
      prisma,
      { hostId: ownerId, eventTypeId },
      { startUtc: new Date(Date.UTC(2026, 9, 13, 10)) },
    );

    const res = await client.post(BASE, { startDate: '2026-10-12', endDate: '2026-10-16' });

    expect(res.body.data.bookingsInRange).toEqual([
      { uid: booking.uid, startUtc: '2026-10-13T10:00:00Z', title: booking.title },
    ]);
    expect(await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } })).toMatchObject({
      status: 'CONFIRMED',
    });
  });

  it('closes every slot inside the range, both ends inclusive', async () => {
    await client.post(BASE, { startDate: '2026-10-13', endDate: '2026-10-15' });

    expect(await slotDates('2026-10-12', '2026-10-16')).toEqual(['2026-10-12', '2026-10-16']);
  });
});
