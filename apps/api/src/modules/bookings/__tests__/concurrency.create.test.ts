import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';

import { Redis } from 'ioredis';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { EventType, PrismaClient } from '@scheduler/db';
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

/**
 * Phase 6 "done when": competing invitees can never double-book a host. Real Postgres and
 * Redis, the real app over HTTP, and a pool big enough that the requests truly overlap in the
 * database (the advisory lock and the exclusion constraint do the work, not the pool).
 */

/** Thursday 2026-10-01 12:00 UTC; the slots are on Monday 10-05 (UTC host, Mon–Fri 09–17). */
const NOW = fromIsoUtc('2026-10-01T12:00:00Z');
const SLOT = '2026-10-05T10:00:00Z';
const PARALLEL = 50;
const POOL_SIZE = 25;

let prisma: PrismaClient;
let redis: Redis;
let server: Server;
let hostId: string;
let username: string;
let intro: EventType;
let round = 0;

const OPEN = { minNoticeMin: 0, windowType: 'INDEFINITE' as const, windowRollingDays: null };

/** Each competitor comes from its own address (the per-IP limit is not what is tested here). */
function book(
  index: number,
  {
    startUtc = SLOT,
    durationMin = 30,
    key = randomUUID(),
    email = `p${String(index)}@test.dev`,
    name = `Invitee ${String(index)}`,
  } = {},
) {
  return request(server)
    .post(`/api/v1/public/bookings/${username}/${intro.slug}`)
    .set('X-Forwarded-For', `198.51.${String(round)}.${String(index + 1)}`)
    .set('Idempotency-Key', key)
    .set('X-Hold-Session', randomUUID())
    .send({
      startUtc,
      durationMin,
      timeZone: 'Asia/Kolkata',
      form: { name, email },
    });
}

const activeAt = (startUtc: string) =>
  prisma.booking.count({
    where: { hostId, startUtc: new Date(startUtc), status: { in: ['CONFIRMED', 'PENDING'] } },
  });

/** Pairs of the host's active bookings whose times overlap (must always be zero). */
async function overlappingPairs(): Promise<number> {
  const [row] = await prisma.$queryRaw<{ count: bigint }[]>`
    SELECT count(*) AS count
    FROM bookings a
    JOIN bookings b
      ON a.host_id = b.host_id
     AND a.id < b.id
     AND tstzrange(a.start_utc, a.end_utc) && tstzrange(b.start_utc, b.end_utc)
    WHERE a.host_id = ${hostId}::uuid
      AND a.status IN ('CONFIRMED', 'PENDING')
      AND b.status IN ('CONFIRMED', 'PENDING')`;
  return Number(row?.count ?? 0);
}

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
  round += 1;
  const { user } = await createOwner(prisma, { name: 'Race Host' });
  ({ id: hostId, username } = user);
  await createSchedule(prisma, hostId, {
    isDefault: true,
    rules: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, startMinute: 540, endMinute: 1020 })),
  });
  intro = await createEventType(prisma, hostId, {
    title: 'Intro call',
    durations: [30, 60],
    defaultDuration: 30,
    settings: OPEN,
  });
});

describe('concurrent bookings (real database)', () => {
  it(`${String(PARALLEL)} invitees racing for one slot → exactly one booking`, async () => {
    const responses = await Promise.all(Array.from({ length: PARALLEL }, (_, i) => book(i)));

    const statuses = responses.map((res) => res.status);
    expect(statuses.filter((status) => status === 201)).toHaveLength(1);
    expect(
      responses.filter((res) => res.status === 409 && res.body.error.code === 'SLOT_TAKEN'),
    ).toHaveLength(PARALLEL - 1);
    expect(await activeAt(SLOT)).toBe(1);
  });

  it(`one Idempotency-Key sent ${String(PARALLEL)} times → one booking, never two rows`, async () => {
    const key = randomUUID();

    const responses = await Promise.all(
      // A retried request: the same key and the very same body.
      Array.from({ length: PARALLEL }, (_, i) =>
        book(i, { key, email: 'same@test.dev', name: 'Same Invitee' }),
      ),
    );

    const created = responses.filter((res) => res.status === 201);
    expect(created.length).toBeGreaterThanOrEqual(1);
    // Replays answer with the same booking; a request that outwaits the in-flight one gets 409.
    expect(new Set(created.map((res) => res.body.data.uid as string)).size).toBe(1);
    const others = responses.filter((res) => res.status !== 201);
    expect(others.every((res) => res.status === 409)).toBe(true);
    expect(await prisma.booking.count({ where: { hostId } })).toBe(1);
  });

  it(`${String(PARALLEL)} requests over 5 overlapping slots → the host never overlaps`, async () => {
    // 60 min at 10:00 overlaps 30 min at 10:00 and 10:30; 60 min at 11:00 overlaps 11:30.
    const slots = [
      { startUtc: '2026-10-05T10:00:00Z', durationMin: 60 },
      { startUtc: '2026-10-05T10:00:00Z', durationMin: 30 },
      { startUtc: '2026-10-05T10:30:00Z', durationMin: 30 },
      { startUtc: '2026-10-05T11:00:00Z', durationMin: 60 },
      { startUtc: '2026-10-05T11:30:00Z', durationMin: 30 },
    ];

    const responses = await Promise.all(
      Array.from({ length: PARALLEL }, (_, i) => book(i, slots[i % slots.length])),
    );

    expect(responses.filter((res) => res.status === 201).length).toBeGreaterThanOrEqual(2);
    expect(responses.every((res) => res.status === 201 || res.status === 409)).toBe(true);
    expect(await overlappingPairs()).toBe(0);
  });
});
