import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';

import { Redis } from 'ioredis';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { EventType, PrismaClient, User } from '@scheduler/db';
import { fromIsoUtc } from '@scheduler/scheduling';
import {
  createBooking,
  createCoHost,
  createEventType,
  createOwner,
  createSchedule,
  flushTestRedis,
  truncateAll,
} from '@scheduler/testing';

import { authClient } from '../../../../__tests__/auth-client';
import type { AuthClient } from '../../../../__tests__/auth-client';
import { appWith, testEnv } from '../../../../__tests__/helpers';
import { fixedClock } from '../../../../lib/clock';

/**
 * Phase 13 M3: a round-robin slot is open while any host is free; each booking goes to one host,
 * picked inside the transaction (priority → weight → recency) under the event's assignment lock.
 */
const NOW = fromIsoUtc('2026-10-01T12:00:00Z');
const DAY = 'from=2026-10-05&to=2026-10-05&tz=UTC';
const POOL_SIZE = 25;
const OPEN = { minNoticeMin: 0, windowType: 'INDEFINITE' as const, windowRollingDays: null };
const WEEKDAYS = (startMinute: number, endMinute: number) =>
  [1, 2, 3, 4, 5].map((weekday) => ({ weekday, startMinute, endMinute }));

let prisma: PrismaClient;
let redis: Redis;
let server: Server;
let owner: User;
let ownerPassword: string;
let alex: User;
let blair: User;
let event: EventType;
let round = 0;

const app = () => appWith({ env: testEnv(), prisma, redis, clock: fixedClock(NOW) });

async function ownerClient(): Promise<AuthClient> {
  const client = await authClient(app(), `198.51.${String(round)}.250`);
  expect(
    (await client.post('/api/v1/auth/login', { email: owner.email, password: ownerPassword }))
      .status,
  ).toBe(200);
  return client;
}

async function makeRoundRobin(
  hosts: { userId: string; priority?: number; weight?: number }[] = [
    { userId: owner.id },
    { userId: alex.id },
    { userId: blair.id },
  ],
) {
  const res = await (
    await ownerClient()
  ).put(`/api/v1/event-types/${event.id}/hosts`, {
    kind: 'ROUND_ROBIN',
    hosts,
  });
  expect(res.status).toBe(200);
  return res;
}

async function slotStarts(): Promise<string[]> {
  const res = await request(server)
    .get(`/api/v1/public/${owner.username}/${event.slug}/slots?${DAY}`)
    .set('X-Forwarded-For', `198.51.${String(round)}.251`);
  expect(res.status).toBe(200);
  return (res.body.data.days as { slots: { start: string }[] }[]).flatMap((day) =>
    day.slots.map((slot) => slot.start),
  );
}

function book(index: number, startUtc: string) {
  return request(server)
    .post(`/api/v1/public/bookings/${owner.username}/${event.slug}`)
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

const hostOf = async (uid: string) =>
  (await prisma.booking.findUniqueOrThrow({ where: { uid }, select: { hostId: true } })).hostId;

/** Pairs of one user's active host rows whose times overlap (must always be zero). */
async function doubleBooked(): Promise<number> {
  const [row] = await prisma.$queryRaw<{ count: bigint }[]>`
    SELECT count(*) AS count FROM booking_hosts a JOIN booking_hosts b
      ON a.user_id = b.user_id AND a.booking_id < b.booking_id
     AND tstzrange(a.start_utc, a.end_utc) && tstzrange(b.start_utc, b.end_utc)
    WHERE a.active AND b.active`;
  return Number(row?.count ?? 0);
}

beforeAll(async () => {
  prisma = createPrismaClient({ url: inject('databaseUrl'), maxConnections: POOL_SIZE });
  redis = new Redis(inject('redisUrl'));
  server = app().listen(0, '127.0.0.1');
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
  ({ user: owner, password: ownerPassword } = await createOwner(prisma, { name: 'Asha Owner' }));
  ({ user: alex } = await createCoHost(prisma, owner.id, { name: 'Alex' }));
  ({ user: blair } = await createCoHost(prisma, owner.id, { name: 'Blair' }));
  for (const user of [owner, alex, blair]) {
    await createSchedule(prisma, user.id, { isDefault: true, rules: WEEKDAYS(540, 1020) });
  }
  event = await createEventType(prisma, owner.id, { title: 'Demo', settings: OPEN });
});

describe('round-robin hosts', () => {
  it('stores priorities and weights, and resets fairness', async () => {
    const res = await makeRoundRobin([
      { userId: owner.id, priority: 3, weight: 50 },
      { userId: alex.id, priority: 1, weight: 20 },
    ]);

    expect(res.body.data.hosts.kind).toBe('ROUND_ROBIN');
    expect(
      res.body.data.hosts.hosts.map((h: { priority: number; weight: number }) => [
        h.priority,
        h.weight,
      ]),
    ).toEqual([
      [3, 50],
      [1, 20],
    ]);
    const reset = await (
      await ownerClient()
    ).post(`/api/v1/event-types/${event.id}/hosts/reset-fairness`);
    expect(reset.status).toBe(204);
    expect(
      (await prisma.eventType.findUniqueOrThrow({ where: { id: event.id } })).roundRobinSince,
    ).not.toBeNull();
  });
});

describe('round-robin slots', () => {
  it('offers a slot while any host is free (the union)', async () => {
    // Owner mornings only, Alex afternoons only, Blair has no schedule at all.
    await prisma.schedule.deleteMany();
    await createSchedule(prisma, owner.id, { isDefault: true, rules: WEEKDAYS(540, 720) });
    await createSchedule(prisma, alex.id, { isDefault: true, rules: WEEKDAYS(780, 960) });
    await makeRoundRobin();

    const starts = await slotStarts();

    expect(starts).toContain('2026-10-05T09:00:00Z');
    expect(starts).toContain('2026-10-05T15:30:00Z');
    expect(starts).not.toContain('2026-10-05T12:00:00Z');
  });

  it('hides a slot only when every host is busy', async () => {
    await makeRoundRobin();
    const other = await createEventType(prisma, owner.id, { title: 'Other', settings: OPEN });
    const at = new Date('2026-10-05T10:00:00Z');
    for (const user of [owner, alex]) {
      await createBooking(prisma, { hostId: user.id, eventTypeId: other.id }, { startUtc: at });
    }
    expect(await slotStarts()).toContain('2026-10-05T10:00:00Z');

    await createBooking(prisma, { hostId: blair.id, eventTypeId: other.id }, { startUtc: at });
    await flushTestRedis(redis); // factory inserts do not bump the slots cache

    expect(await slotStarts()).not.toContain('2026-10-05T10:00:00Z');
  });
});

describe('round-robin booking', () => {
  it('spreads bookings over equal hosts, recording each assignment', async () => {
    await makeRoundRobin();

    const hosts: string[] = [];
    for (const [index, time] of ['09:00', '10:00', '11:00'].entries()) {
      const res = await book(index, `2026-10-05T${time}:00Z`);
      expect(res.status).toBe(201);
      hosts.push(await hostOf(res.body.data.uid as string));
    }

    expect(new Set(hosts)).toEqual(new Set([owner.id, alex.id, blair.id]));
    const assignments = await prisma.hostAssignment.findMany();
    expect(assignments.every((assignment) => assignment.lastAssignedAt !== null)).toBe(true);
  });

  it('only gives bookings to the highest priority that is free', async () => {
    await makeRoundRobin([
      { userId: owner.id, priority: 1 },
      { userId: alex.id, priority: 3 },
      { userId: blair.id, priority: 2 },
    ]);

    const first = await book(0, '2026-10-05T09:00:00Z');
    const second = await book(1, '2026-10-05T10:00:00Z');

    expect(await hostOf(first.body.data.uid as string)).toBe(alex.id);
    expect(await hostOf(second.body.data.uid as string)).toBe(alex.id);
  });

  it('20 concurrent bookings at distinct slots: nobody double-booked, counts consistent', async () => {
    await makeRoundRobin();
    const times = Array.from({ length: 16 }, (_, index) => {
      const minutes = 9 * 60 + index * 30;
      return `2026-10-05T${String(Math.floor(minutes / 60)).padStart(2, '0')}:${minutes % 60 === 0 ? '00' : '30'}:00Z`;
    });
    const tuesday = times.slice(0, 4).map((time) => time.replace('10-05', '10-06'));

    const results = await Promise.all(
      [...times, ...tuesday].map((startUtc, index) => book(index, startUtc)),
    );

    expect(results.filter((res) => res.status === 201)).toHaveLength(20);
    expect(await doubleBooked()).toBe(0);
    // The assignment lock serialised them: equal hosts end within one booking of each other.
    const counts = await prisma.booking.groupBy({ by: ['hostId'], _count: { _all: true } });
    const values = counts.map((row) => row._count._all);
    expect(Math.max(...values) - Math.min(...values)).toBeLessThanOrEqual(1);
  });

  it('the same slot with two free hosts: two bookings to two hosts, then 409', async () => {
    await makeRoundRobin();
    const other = await createEventType(prisma, owner.id, { title: 'Other', settings: OPEN });
    await createBooking(
      prisma,
      { hostId: blair.id, eventTypeId: other.id },
      { startUtc: new Date('2026-10-05T14:00:00Z') },
    );

    const results = await Promise.all(
      Array.from({ length: 6 }, (_, index) => book(index, '2026-10-05T14:00:00Z')),
    );

    const created = results.filter((res) => res.status === 201);
    expect(created).toHaveLength(2);
    expect(results.filter((res) => res.status === 409)).toHaveLength(4);
    const hosts = await Promise.all(created.map((res) => hostOf(res.body.data.uid as string)));
    expect(new Set(hosts)).toEqual(new Set([owner.id, alex.id]));
    expect(await doubleBooked()).toBe(0);
  });
});

describe('reassignment', () => {
  async function booked() {
    await makeRoundRobin();
    const res = await book(0, '2026-10-05T11:00:00Z');
    expect(res.status).toBe(201);
    const uid = res.body.data.uid as string;
    return { uid, host: await hostOf(uid) };
  }

  it('moves the booking to the next host and announces it', async () => {
    const { uid, host } = await booked();

    const res = await (await ownerClient()).post(`/api/v1/bookings/${uid}/reassign`, {});

    expect(res.status).toBe(200);
    expect(res.body.data.reassignable).toBe(true);
    const moved = await prisma.booking.findUniqueOrThrow({ where: { uid } });
    expect(moved.hostId).not.toBe(host);
    expect(res.body.data.host.userId).toBe(moved.hostId);
    expect(moved.version).toBe(2);
    expect(moved.icsSequence).toBe(1);
    const outbox = await prisma.domainEvent.findFirstOrThrow({
      where: { type: 'booking.reassigned' },
    });
    expect(outbox.payload).toMatchObject({
      previousHostId: host,
      hostId: moved.hostId,
      version: 2,
    });
    expect(await doubleBooked()).toBe(0);
  });

  it('moves it to a chosen host, and refuses one who is busy then (409)', async () => {
    const { uid, host } = await booked();
    const [free, busy] = [owner.id, alex.id, blair.id].filter((id) => id !== host);
    const other = await createEventType(prisma, owner.id, { title: 'Other', settings: OPEN });
    await createBooking(
      prisma,
      { hostId: busy ?? '', eventTypeId: other.id },
      { startUtc: new Date('2026-10-05T11:00:00Z') },
    );
    const client = await ownerClient();

    const refused = await client.post(`/api/v1/bookings/${uid}/reassign`, { userId: busy });
    const moved = await client.post(`/api/v1/bookings/${uid}/reassign`, { userId: free });

    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('SLOT_TAKEN');
    expect(moved.status).toBe(200);
    expect(await hostOf(uid)).toBe(free);
  });

  it('refuses a booking of a one-host event (409)', async () => {
    const solo = await createEventType(prisma, owner.id, { title: 'Solo', settings: OPEN });
    const booking = await createBooking(
      prisma,
      { hostId: owner.id, eventTypeId: solo.id },
      { startUtc: new Date('2026-10-05T11:00:00Z') },
    );

    const res = await (await ownerClient()).post(`/api/v1/bookings/${booking.uid}/reassign`, {});

    expect(res.status).toBe(409);
  });

  it("lists a removed co-host's bookings and reassigns them all", async () => {
    await makeRoundRobin([{ userId: alex.id }, { userId: blair.id }]);
    const res = await book(0, '2026-10-05T11:00:00Z');
    const uid = res.body.data.uid as string;
    const assigned = await hostOf(uid);
    const client = await ownerClient();
    expect((await client.delete(`/api/v1/team/members/${assigned}`)).status).toBe(204);

    const listed = await client.get(`/api/v1/team/members/${assigned}/bookings`);
    const all = await client.post(`/api/v1/team/members/${assigned}/reassign-bookings`);

    expect(listed.body.data.bookings.map((b: { uid: string }) => b.uid)).toEqual([uid]);
    expect(all.body.data).toEqual({ reassigned: [uid], failed: [], manual: [] });
    expect(await hostOf(uid)).not.toBe(assigned);
  });
});
