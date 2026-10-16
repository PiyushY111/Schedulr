import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';

import { Redis } from 'ioredis';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { getAvailabilityVersion } from '@scheduler/cache';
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

import { stubDeps, testEnv } from '../../../__tests__/helpers';
import { createApp } from '../../../app';
import { buildServices } from '../../../app-services';
import type { AppServices } from '../../../app-services';
import type { Clock } from '../../../lib/clock';

/**
 * Phase 11 M1 against real Postgres and Redis: durable holds hide time from the public slots and
 * block bookings over it, unless the booking consumes its own hold or the owner overrides.
 */

/** Thursday 2026-10-01 12:00 UTC; slots on Monday 10-05 (UTC host, Mon–Fri 09–17). */
const START = fromIsoUtc('2026-10-01T12:00:00Z');
const HOUR_MS = 3_600_000;
const SLOT = '2026-10-05T10:00:00Z';
const MONDAY = 'from=2026-10-05&to=2026-10-05&tz=UTC';
const PARALLEL = 20;
const POOL_SIZE = 25;

let prisma: PrismaClient;
let redis: Redis;
let server: Server;
let services: AppServices;
let ownerId: string;
let username: string;
let intro: EventType;
let now = START;
let round = 0;
const clock: Clock = { now: () => now };

const OPEN = { minNoticeMin: 0, windowType: 'INDEFINITE' as const, windowRollingDays: null };

const slots = () =>
  request(server)
    .get(`/api/v1/public/${username}/${intro.slug}/slots?${MONDAY}`)
    .set('X-Forwarded-For', `198.51.${String(round)}.250`);

const offered = async () =>
  ((await slots()).body as { data: { days: { slots: { start: string }[] }[] } }).data.days.flatMap(
    (day) => day.slots.map((slot) => slot.start),
  );

function book(index: number, startUtc = SLOT) {
  return request(server)
    .post(`/api/v1/public/bookings/${username}/${intro.slug}`)
    .set('X-Forwarded-For', `198.51.${String(round)}.${String(index + 1)}`)
    .set('Idempotency-Key', randomUUID())
    .set('X-Hold-Session', randomUUID())
    .send({
      startUtc,
      durationMin: 30,
      timeZone: 'UTC',
      form: { name: `Invitee ${String(index)}`, email: `p${String(index)}@test.dev` },
    });
}

const holdAt = (startUtc: string, { sourceId = randomUUID(), hours = 24, minutes = 30 } = {}) =>
  services.durableHolds.create(ownerId, [
    {
      source: 'POLL',
      sourceId,
      optionRef: 'option-1',
      range: { start: fromIsoUtc(startUtc), end: fromIsoUtc(startUtc) + minutes * 60_000 },
      expiresAt: now + hours * HOUR_MS,
    },
  ]);

const activeBookingsAt = (startUtc: string) =>
  prisma.booking.count({
    where: { hostId: ownerId, startUtc: new Date(startUtc), status: 'CONFIRMED' },
  });

beforeAll(async () => {
  prisma = createPrismaClient({ url: inject('databaseUrl'), maxConnections: POOL_SIZE });
  redis = new Redis(inject('redisUrl'));
  const deps = stubDeps({ env: testEnv(), prisma, redis, clock });
  services = buildServices(deps);
  server = createApp(deps).listen(0, '127.0.0.1');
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
  now = START;
  round += 1;
  const { user } = await createOwner(prisma, { name: 'Hold Host' });
  ({ id: ownerId, username } = user);
  await createSchedule(prisma, ownerId, {
    isDefault: true,
    rules: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, startMinute: 540, endMinute: 1020 })),
  });
  intro = await createEventType(prisma, ownerId, { title: 'Intro', settings: OPEN });
});

describe('durable holds (Phase 11 M1, real database)', () => {
  it('removes the held range from GET …/slots', async () => {
    expect(await offered()).toContain(SLOT);

    await holdAt(SLOT);

    expect(await offered()).not.toContain(SLOT);
  });

  it('gives an expired hold back without any job running', async () => {
    await holdAt(SLOT, { hours: 1 });
    expect(await offered()).not.toContain(SLOT);

    now += 2 * HOUR_MS;
    // A new cache entry (the expiry job, which would bump the version, never ran here).
    await flushTestRedis(redis);

    expect(await offered()).toContain(SLOT);
    expect((await book(0)).status).toBe(201);
  });

  it('refuses a booking over a hold with 409 SLOT_HELD and three alternatives', async () => {
    await holdAt(SLOT);

    const res = await book(0);

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('SLOT_HELD');
    expect(res.body.error.details.nextSlots).toHaveLength(3);
    expect(await activeBookingsAt(SLOT)).toBe(0);
  });

  it('books through its own hold with consumeHold and releases it in the same transaction', async () => {
    const sourceId = randomUUID();
    const [hold] = await holdAt(SLOT, { sourceId });

    const confirmation = await services.bookings.create({
      username,
      slug: intro.slug,
      body: {
        startUtc: SLOT,
        durationMin: 30,
        timeZone: 'UTC',
        form: { name: 'Voter', email: 'voter@test.dev' },
      },
      idempotencyKey: randomUUID(),
      holdSession: null,
      consumeHold: { source: 'POLL', sourceId, optionRef: 'option-1' },
    });

    expect(confirmation.uid).toHaveLength(22);
    expect(await activeBookingsAt(SLOT)).toBe(1);
    const row = await prisma.slotHold.findUniqueOrThrow({ where: { id: hold?.id ?? '' } });
    expect(row.releasedAt).not.toBeNull();
  });

  it('never lets a hold and a booking of the same time both succeed (×20 in parallel)', async () => {
    for (let attempt = 0; attempt < PARALLEL; attempt += 1) {
      await prisma.booking.deleteMany();
      await prisma.slotHold.deleteMany();
      round += 1;

      const [holdResult, bookResult] = await Promise.allSettled([holdAt(SLOT), book(attempt)]);

      const held = holdResult.status === 'fulfilled';
      const booked = bookResult.status === 'fulfilled' && bookResult.value.status === 201;
      expect(held && booked).toBe(false);
      expect(held || booked).toBe(true);
    }
  });

  it('refuses 20 parallel public bookings of a poll-held time; once released, exactly one wins', async () => {
    const pollId = randomUUID();
    await holdAt(SLOT, { sourceId: pollId });

    const whileHeld = await Promise.all(Array.from({ length: PARALLEL }, (_, n) => book(n)));
    await services.durableHolds.releaseBySource(ownerId, 'POLL', pollId);
    round += 1;
    const afterClose = await Promise.all(Array.from({ length: PARALLEL }, (_, n) => book(n)));

    expect(whileHeld.filter((res) => res.status === 201)).toHaveLength(0);
    expect(afterClose.filter((res) => res.status === 201)).toHaveLength(1);
    expect([...new Set(afterClose.map((res) => res.status))].sort()).toEqual([201, 409]);
    expect(await activeBookingsAt(SLOT)).toBe(1);
  });

  it('respects the event buffers next to a hold', async () => {
    await prisma.eventTypeSettings.update({
      where: { eventTypeId: intro.id },
      data: { bufferBeforeMin: 15, bufferAfterMin: 0 },
    });
    await holdAt('2026-10-05T10:00:00.000Z');

    // 10:30 starts right after the hold: its 15-minute before-buffer runs into it.
    const adjacent = await book(0, '2026-10-05T10:30:00.000Z');
    const clear = await book(1, '2026-10-05T11:00:00.000Z');

    expect(adjacent.status).toBe(409);
    expect(adjacent.body.error.code).toBe('SLOT_HELD');
    expect(clear.status).toBe(201);
  });

  it('lets the owner book over a hold only after "Book anyway", and keeps the hold', async () => {
    const [hold] = await holdAt(SLOT);
    const body = {
      eventTypeId: intro.id,
      startUtc: SLOT,
      durationMin: 30,
      timeZone: 'UTC',
      form: { name: 'Walk-in', email: 'walkin@test.dev' },
    };

    const warned = services.bookings.createForOwner({
      ownerId,
      body,
      idempotencyKey: randomUUID(),
    });
    await expect(warned).rejects.toMatchObject({
      status: 409,
      details: { overridable: true, reason: 'HELD' },
    });

    await services.bookings.createForOwner({
      ownerId,
      body: { ...body, override: true },
      idempotencyKey: randomUUID(),
    });

    expect(await activeBookingsAt(SLOT)).toBe(1);
    const row = await prisma.slotHold.findUniqueOrThrow({ where: { id: hold?.id ?? '' } });
    expect(row.releasedAt).toBeNull();
  });

  it('bumps the availability cache version on create and release', async () => {
    const sourceId = randomUUID();
    const before = await getAvailabilityVersion(redis, ownerId);

    const [hold] = await holdAt(SLOT, { sourceId });
    const afterCreate = await getAvailabilityVersion(redis, ownerId);
    await services.durableHolds.release(ownerId, hold?.id ?? '');
    const afterRelease = await getAvailabilityVersion(redis, ownerId);

    expect(afterCreate).toBeGreaterThan(before);
    expect(afterRelease).toBeGreaterThan(afterCreate);
    expect(await offered()).toContain(SLOT);
  });
});
