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
  createCalendarConnection,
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
 * Phase 13 M2: a collective event offers only the times every host is free, and its booking
 * holds every host (one booking_hosts row each), with the exclusion constraint as the last word.
 */
const NOW = fromIsoUtc('2026-10-01T12:00:00Z');
const DAY = 'from=2026-10-05&to=2026-10-05&tz=UTC';
const PARALLEL = 20;
const POOL_SIZE = 25;
const OPEN = { minNoticeMin: 0, windowType: 'INDEFINITE' as const, windowRollingDays: null };
const WEEKDAYS = (startMinute: number, endMinute: number) =>
  [1, 2, 3, 4, 5].map((weekday) => ({ weekday, startMinute, endMinute }));

let prisma: PrismaClient;
let redis: Redis;
let server: Server;
let owner: User;
let ownerPassword: string;
let coHost: User;
let event: EventType;
let round = 0;

const app = () => appWith({ env: testEnv(), prisma, redis, clock: fixedClock(NOW) });

async function signedIn(email: string, password: string): Promise<AuthClient> {
  const client = await authClient(app(), `198.51.${String(round)}.250`);
  expect((await client.post('/api/v1/auth/login', { email, password })).status).toBe(200);
  return client;
}

async function makeCollective(hosts: string[] = [owner.id, coHost.id]) {
  const client = await signedIn(owner.email, ownerPassword);
  return client.put(`/api/v1/event-types/${event.id}/hosts`, {
    kind: 'COLLECTIVE',
    hosts: hosts.map((userId) => ({ userId })),
  });
}

async function slotStarts(slug = event.slug): Promise<string[]> {
  const res = await request(server)
    .get(`/api/v1/public/${owner.username}/${slug}/slots?${DAY}`)
    .set('X-Forwarded-For', `198.51.${String(round)}.251`);
  expect(res.status).toBe(200);
  return (res.body.data.days as { slots: { start: string }[] }[]).flatMap((day) =>
    day.slots.map((slot) => slot.start),
  );
}

function book(index: number, startUtc: string, slug = event.slug) {
  return request(server)
    .post(`/api/v1/public/bookings/${owner.username}/${slug}`)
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
  ({ user: coHost } = await createCoHost(prisma, owner.id, { name: 'Sam Cohost' }));
  // Owner: UTC 09–17. Co-host: Kolkata 14:00–20:00 (08:30–14:30Z). Overlap: 09:00–14:30Z.
  await createSchedule(prisma, owner.id, { isDefault: true, rules: WEEKDAYS(540, 1020) });
  await createSchedule(prisma, coHost.id, {
    isDefault: true,
    timeZone: 'Asia/Kolkata',
    rules: WEEKDAYS(840, 1200),
  });
  event = await createEventType(prisma, owner.id, { title: 'Panel', settings: OPEN });
});

describe('PUT /event-types/:id/hosts', () => {
  it('makes the event collective with the owner and a co-host', async () => {
    const res = await makeCollective();

    expect(res.status).toBe(200);
    expect(res.body.data.hosts.kind).toBe('COLLECTIVE');
    expect(res.body.data.hosts.hosts.map((h: { userId: string }) => h.userId)).toEqual([
      owner.id,
      coHost.id,
    ]);
  });

  it("refuses someone outside the owner's team", async () => {
    const { user: stranger } = await createOwner(prisma);

    const res = await makeCollective([owner.id, stranger.id]);

    expect(res.status).toBe(400);
    expect(await prisma.hostAssignment.count()).toBe(0);
  });

  it('refuses hosts on an event with group seats', async () => {
    await prisma.eventTypeSettings.update({
      where: { eventTypeId: event.id },
      data: { seatLimit: 5 },
    });
    await prisma.eventType.update({ where: { id: event.id }, data: { kind: 'GROUP' } });

    expect((await makeCollective()).status).toBe(400);
  });

  it('turns the event back into a one-on-one', async () => {
    await makeCollective();
    const client = await signedIn(owner.email, ownerPassword);

    const res = await client.put(`/api/v1/event-types/${event.id}/hosts`, {
      kind: 'ONE_ON_ONE',
      hosts: [],
    });

    expect(res.body.data.hosts).toEqual({ kind: 'ONE_ON_ONE', hosts: [] });
    expect((await slotStarts()).length).toBe(16);
  });
});

describe('collective slots', () => {
  it('offers only the hours both hosts work, each in their own zone', async () => {
    await makeCollective();

    const starts = await slotStarts();

    expect(starts[0]).toBe('2026-10-05T09:00:00Z');
    expect(starts.at(-1)).toBe('2026-10-05T14:00:00Z');
    expect(starts).toHaveLength(11);
  });

  it("hides a slot when one host is busy, and shows it again once they're removed", async () => {
    await makeCollective();
    const other = await createEventType(prisma, owner.id, { title: 'Other', settings: OPEN });
    // The co-host already hosts another meeting at 10:00 (organized by the owner, M1 rows).
    const busy = await createBooking(
      prisma,
      { hostId: owner.id, eventTypeId: other.id },
      { startUtc: new Date('2026-10-05T12:00:00Z') },
    );
    await prisma.$executeRaw`
      UPDATE booking_hosts SET user_id = ${coHost.id}::uuid WHERE booking_id = ${busy.id}::uuid`;

    expect(await slotStarts()).not.toContain('2026-10-05T12:00:00Z');

    // A co-host removed from the team leaves the event (their assignment goes inactive).
    const client = await signedIn(owner.email, ownerPassword);
    expect((await client.delete(`/api/v1/team/members/${coHost.id}`)).status).toBe(204);
    expect(await slotStarts()).toContain('2026-10-05T12:00:00Z');
  });

  it("hides the day when a host's own daily cap is reached", async () => {
    await makeCollective();
    await prisma.globalRule.create({
      data: {
        ownerId: coHost.id,
        type: 'MAX_MEETINGS_PER_DAY',
        config: { limit: 1 },
      },
    });
    const other = await createEventType(prisma, owner.id, { title: 'Other', settings: OPEN });
    const busy = await createBooking(
      prisma,
      { hostId: owner.id, eventTypeId: other.id },
      { startUtc: new Date('2026-10-05T16:00:00Z') },
    );
    await prisma.$executeRaw`
      UPDATE booking_hosts SET user_id = ${coHost.id}::uuid WHERE booking_id = ${busy.id}::uuid`;

    expect(await slotStarts()).toEqual([]);
  });

  it('fails closed: a host whose calendar needs reconnecting hides every slot', async () => {
    await makeCollective();
    await createCalendarConnection(prisma, coHost.id, { status: 'NEEDS_RECONNECT' });

    expect(await slotStarts()).toEqual([]);
  });

  it("falls back to the last active host's own availability", async () => {
    await makeCollective();
    await prisma.hostAssignment.updateMany({
      where: { userId: coHost.id },
      data: { active: false },
    });

    expect(await slotStarts()).toHaveLength(16);
  });
});

describe('collective booking', () => {
  it('books every host: the owner organizes, the co-host gets a HOST row', async () => {
    await makeCollective();

    const res = await book(0, '2026-10-05T10:00:00Z');

    expect(res.status).toBe(201);
    const booking = await prisma.booking.findFirstOrThrow({ include: { hosts: true } });
    expect(booking.hostId).toBe(owner.id);
    expect(
      booking.hosts
        .map((h) => [h.userId, h.role, h.active] as const)
        .sort((a, b) => (a[1] < b[1] ? 1 : -1)),
    ).toEqual([
      [owner.id, 'ORGANIZER', true],
      [coHost.id, 'HOST', true],
    ]);
    // The booked time is gone for the event, and for the co-host everywhere.
    expect(await slotStarts()).not.toContain('2026-10-05T10:00:00Z');
  });

  it('refuses a slot one host is not free for (409 with collective alternatives)', async () => {
    await makeCollective();

    // 15:00Z: the owner works, the co-host (until 14:30Z) does not.
    const res = await book(0, '2026-10-05T15:00:00Z');

    expect(res.status).toBe(409);
    expect(await prisma.booking.count()).toBe(0);
  });

  it(`lets exactly one of ${String(PARALLEL)} parallel bookings take the slot`, async () => {
    await makeCollective();

    const results = await Promise.all(
      Array.from({ length: PARALLEL }, (_, index) => book(index, '2026-10-05T11:00:00Z')),
    );

    expect(results.filter((res) => res.status === 201)).toHaveLength(1);
    expect(results.filter((res) => res.status !== 201).every((res) => res.status === 409)).toBe(
      true,
    );
    for (const userId of [owner.id, coHost.id]) {
      expect(
        await prisma.bookingHost.count({
          where: { userId, active: true, startUtc: new Date('2026-10-05T11:00:00Z') },
        }),
      ).toBe(1);
    }
  });

  it("never double-books a host between a collective and the owner's one-on-one", async () => {
    await makeCollective();
    const solo = await createEventType(prisma, owner.id, { title: 'Solo', settings: OPEN });

    const results = await Promise.all(
      Array.from({ length: 10 }, (_, index) =>
        book(index, '2026-10-05T13:00:00Z', index % 2 === 0 ? event.slug : solo.slug),
      ),
    );

    expect(results.filter((res) => res.status === 201)).toHaveLength(1);
    expect(
      await prisma.bookingHost.count({
        where: { userId: owner.id, active: true, startUtc: new Date('2026-10-05T13:00:00Z') },
      }),
    ).toBe(1);
  });

  it("invalidates every host's cached slots", async () => {
    await makeCollective();
    const before = await Promise.all(
      [owner.id, coHost.id].map((id) => redis.get(`avail:ver:${id}`)),
    );

    expect((await book(0, '2026-10-05T10:00:00Z')).status).toBe(201);

    const after = await Promise.all(
      [owner.id, coHost.id].map((id) => redis.get(`avail:ver:${id}`)),
    );
    expect(Number(after[0])).toBeGreaterThan(Number(before[0] ?? 0));
    expect(Number(after[1])).toBeGreaterThan(Number(before[1] ?? 0));
  });

  it('lets the co-host see the booking in their list', async () => {
    await makeCollective();
    const uid = (await book(0, '2026-10-05T10:00:00Z')).body.data.uid as string;
    const coHostClient = await authClient(app(), `198.51.${String(round)}.252`);
    await coHostClient.post('/api/v1/auth/login', {
      email: coHost.email,
      password: 'test-password-1234',
    });

    expect((await coHostClient.get(`/api/v1/bookings/${uid}`)).status).toBe(200);
  });
});
