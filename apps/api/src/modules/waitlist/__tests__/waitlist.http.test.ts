import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';

import { Redis } from 'ioredis';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { EventType, PrismaClient, User } from '@scheduler/db';
import { fromIsoUtc } from '@scheduler/scheduling';
import {
  createAttendee,
  createBooking,
  createEventType,
  createOwner,
  createSchedule,
  flushTestRedis,
  truncateAll,
} from '@scheduler/testing';

import { authClient } from '../../../__tests__/auth-client';
import { appWith, testEnv } from '../../../__tests__/helpers';
import { fixedClock } from '../../../lib/clock';
import { generateToken, hashToken } from '../../../lib/tokens';

/**
 * Phase 13 M6: joining a waitlist for a full time, and claiming an offer. Offers are made by
 * the worker (its tests); here they are written as the worker writes them.
 */
const NOW = fromIsoUtc('2026-10-01T12:00:00Z');
const TEN = '2026-10-05T10:00:00Z';
const OPEN = { minNoticeMin: 0, windowType: 'INDEFINITE' as const, windowRollingDays: null };
const WAITLIST = { waitlistEnabled: true, waitlistMaxEntries: 20 };
const MINUTE = 60_000;

let prisma: PrismaClient;
let redis: Redis;
let server: Server;
let owner: User;
let ownerPassword: string;
let event: EventType;
let round = 0;

const app = () => appWith({ env: testEnv(), prisma, redis, clock: fixedClock(NOW) });
const ip = (n: number) => `198.53.${String(round)}.${String(n)}`;

function join(
  body: Record<string, unknown> = {},
  { slug = event.slug, from = 1 }: { slug?: string; from?: number } = {},
) {
  return request(server)
    .post(`/api/v1/public/waitlist/${owner.username}/${slug}`)
    .set('X-Forwarded-For', ip(from))
    .send({
      target: { type: 'SLOT', startUtc: TEN },
      durationMin: 30,
      timeZone: 'UTC',
      name: 'Sam Lee',
      email: 'sam@example.com',
      ...body,
    });
}

function book(body: Record<string, unknown> = {}, from = 50) {
  return request(server)
    .post(`/api/v1/public/bookings/${owner.username}/${event.slug}`)
    .set('X-Forwarded-For', ip(from))
    .set('Idempotency-Key', randomUUID())
    .send({
      startUtc: TEN,
      durationMin: 30,
      timeZone: 'UTC',
      form: { name: 'Kim Other', email: 'kim@example.com' },
      ...body,
    });
}

function claim(token: string, body: Record<string, unknown> = {}, from = 60) {
  return request(server)
    .post('/api/v1/public/bookings')
    .set('X-Forwarded-For', ip(from))
    .set('Idempotency-Key', randomUUID())
    .send({
      waitlistToken: token,
      startUtc: TEN,
      durationMin: 30,
      timeZone: 'UTC',
      form: { name: 'Sam Lee', email: 'sam@example.com' },
      ...body,
    });
}

/** The booking that fills 10:00. */
const fill = () =>
  createBooking(prisma, { hostId: owner.id, eventTypeId: event.id }, { startUtc: new Date(TEN) });

/** An entry offered 10:00 as the worker leaves it (one-on-one: with its slot hold). */
async function offered({
  expiresAt = NOW + 30 * MINUTE,
  hold = true,
  email = 'sam@example.com',
  position = 1,
} = {}) {
  const token = generateToken();
  const entry = await prisma.waitlistEntry.create({
    data: {
      eventTypeId: event.id,
      targetType: 'SLOT',
      slotStartUtc: new Date(TEN),
      targetKey: 'slot:2026-10-05T10:00:00Z',
      durationMin: 30,
      timeZone: 'UTC',
      email,
      name: 'Sam Lee',
      position,
      status: 'OFFERED',
      leaveTokenHash: hashToken(generateToken()),
      claimTokenHash: hashToken(token),
      offeredSlotUtc: new Date(TEN),
      offeredAt: new Date(NOW - MINUTE),
      offerExpiresAt: new Date(expiresAt),
    },
  });
  if (hold) {
    await prisma.slotHold.create({
      data: {
        ownerId: owner.id,
        source: 'WAITLIST',
        sourceId: entry.id,
        startUtc: new Date(TEN),
        endUtc: new Date(fromIsoUtc(TEN) + 30 * MINUTE),
        expiresAt: new Date(expiresAt),
        createdAt: new Date(NOW - MINUTE),
      },
    });
  }
  return { entry, token };
}

beforeAll(async () => {
  prisma = createPrismaClient({ url: inject('databaseUrl'), maxConnections: 30 });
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
  round += 1;
  await truncateAll(prisma);
  await flushTestRedis(redis);
  const created = await createOwner(prisma, { name: 'Piyush Owner' });
  owner = created.user;
  ownerPassword = created.password;
  await createSchedule(prisma, owner.id, {
    isDefault: true,
    rules: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, startMinute: 540, endMinute: 1020 })),
  });
  event = await createEventType(prisma, owner.id, {
    title: 'Intro call',
    durations: [30],
    settings: { ...OPEN, ...WAITLIST },
  });
});

describe('the slots page', () => {
  it('lists a taken time as full when the event has a waitlist', async () => {
    await fill();

    const res = await request(server)
      .get(
        `/api/v1/public/${owner.username}/${event.slug}/slots?from=2026-10-05&to=2026-10-05&tz=UTC`,
      )
      .set('X-Forwarded-For', ip(9));

    expect(res.status).toBe(200);
    expect(res.body.data.full).toEqual([
      { date: '2026-10-05', slots: [{ start: TEN, end: '2026-10-05T10:30:00Z' }] },
    ]);
    const page = await request(server)
      .get(`/api/v1/public/${owner.username}/${event.slug}`)
      .set('X-Forwarded-For', ip(9));
    expect(page.body.data.event.waitlist).toBe(true);
  });
});

describe('POST /public/waitlist/:username/:eventSlug', () => {
  it('puts people in line for a full time, in order', async () => {
    await fill();

    const first = await join();
    const second = await join({ email: 'kim@example.com', name: 'Kim' }, { from: 2 });

    expect(first.status).toBe(201);
    expect(first.body.data).toEqual({
      position: 1,
      ahead: 0,
      target: { type: 'SLOT', startUtc: TEN, endUtc: '2026-10-05T10:30:00Z' },
    });
    expect(second.body.data).toMatchObject({ position: 2, ahead: 1 });
  });

  it('refuses the same person twice, a free time, and an event without a waitlist', async () => {
    await fill();
    const free = await join({ target: { type: 'SLOT', startUtc: '2026-10-05T11:00:00Z' } });
    await join();
    const twice = await join({ email: 'SAM@example.com' }, { from: 2 });
    await prisma.eventTypeSettings.update({
      where: { eventTypeId: event.id },
      data: { waitlistEnabled: false },
    });
    const off = await join({ email: 'lee@example.com' }, { from: 3 });

    expect(free.status).toBe(409);
    expect(twice.status).toBe(409);
    expect(off.status).toBe(409);
    expect(await prisma.waitlistEntry.count()).toBe(1);
  });

  it('stops at the event’s maximum', async () => {
    await fill();
    await prisma.eventTypeSettings.update({
      where: { eventTypeId: event.id },
      data: { waitlistMaxEntries: 1 },
    });
    await join();

    const res = await join({ email: 'kim@example.com' }, { from: 2 });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('WAITLIST_FULL');
  });

  it('waits for a full day', async () => {
    await prisma.eventTypeSettings.update({
      where: { eventTypeId: event.id },
      data: { dailyLimit: 1 },
    });
    await fill();

    const res = await join({ target: { type: 'DAY', date: '2026-10-05' } });

    expect(res.status).toBe(201);
    expect(res.body.data.target).toEqual({ type: 'DAY', date: '2026-10-05' });
  });

  it('keeps positions strictly increasing under 20 parallel joins', async () => {
    await fill();

    const results = await Promise.all(
      Array.from({ length: 20 }, (_, n) =>
        join({ email: `p${String(n)}@example.com` }, { from: 100 + n }),
      ),
    );

    expect(results.map((res) => res.status)).toEqual(Array.from({ length: 20 }, () => 201));
    const positions = (await prisma.waitlistEntry.findMany({ select: { position: true } }))
      .map((row) => row.position)
      .sort((a, b) => a - b);
    expect(positions).toEqual(Array.from({ length: 20 }, (_, n) => n + 1));
  });
});

describe('claiming an offer', () => {
  it('keeps the held time from everyone else during the offer', async () => {
    await offered();

    const res = await book();

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('SLOT_HELD');
  });

  it('books the offered time within the window and consumes the hold', async () => {
    const { entry, token } = await offered();

    const res = await claim(token);

    expect(res.status).toBe(201);
    const after = await prisma.waitlistEntry.findUniqueOrThrow({ where: { id: entry.id } });
    expect(after).toMatchObject({ status: 'CLAIMED', claimTokenHash: null });
    expect(after.claimedBookingId).not.toBeNull();
    expect(await prisma.slotHold.count({ where: { sourceId: entry.id, releasedAt: null } })).toBe(
      0,
    );
  });

  it('is 410 once the window passed', async () => {
    const { token } = await offered({ expiresAt: NOW - MINUTE });

    const res = await claim(token);

    expect(res.status).toBe(410);
    expect(res.body.error.code).toBe('OFFER_EXPIRED');
    expect(await prisma.booking.count()).toBe(0);
  });

  it('books once when the same link is claimed twice at once', async () => {
    const { token } = await offered();

    const results = await Promise.all([claim(token, {}, 61), claim(token, {}, 62)]);

    expect(results.map((res) => res.status).sort()).toEqual([201, 410]);
    expect(await prisma.booking.count()).toBe(1);
  });

  it('only books the offered time, at the length waited for', async () => {
    const { token } = await offered();

    const res = await claim(token, { startUtc: '2026-10-05T11:00:00Z' });

    expect(res.status).toBe(400);
  });

  it('holds a freed group seat for the claimer only', async () => {
    const group = await createEventType(prisma, owner.id, {
      durations: [30],
      settings: { ...OPEN, ...WAITLIST, seatLimit: 2 },
    });
    await prisma.eventType.update({ where: { id: group.id }, data: { kind: 'GROUP' } });
    const session = await createBooking(
      prisma,
      { hostId: owner.id, eventTypeId: group.id },
      { startUtc: new Date(TEN), seatLimit: 2, seatsTaken: 1 },
    );
    await createAttendee(prisma, session.id, { name: 'Ann', email: 'ann@example.com' });
    event = group;
    const { token } = await offered({ hold: false });

    const other = await book();
    const mine = await claim(token);

    expect(other.status).toBe(409);
    expect(other.body.error.code).toBe('SEATS_FULL');
    expect(mine.status).toBe(201);
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: session.id } })).seatsTaken).toBe(
      2,
    );
  });
});

describe('the links', () => {
  it('shows the offer without changing it', async () => {
    const { token } = await offered();

    const res = await request(server)
      .get(`/api/v1/public/w/${token}`)
      .set('X-Forwarded-For', ip(7));

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      status: 'OFFERED',
      slot: { startUtc: TEN, endUtc: '2026-10-05T10:30:00Z' },
      expiresAt: '2026-10-01T12:30:00Z',
      email: 'sam@example.com',
      username: owner.username,
      eventSlug: event.slug,
    });
    expect(res.headers['cache-control']).toBe('no-store');
    expect((await prisma.waitlistEntry.findFirstOrThrow()).status).toBe('OFFERED');
  });

  it('leaves by the link, letting go of an offer and its hold', async () => {
    await fill();
    await join();
    const leave = generateToken();
    const entry = await prisma.waitlistEntry.findFirstOrThrow();
    await prisma.waitlistEntry.update({
      where: { id: entry.id },
      data: { leaveTokenHash: hashToken(leave) },
    });

    const view = await request(server)
      .get(`/api/v1/public/waitlist/leave/${leave}`)
      .set('X-Forwarded-For', ip(8));
    const left = await request(server)
      .post(`/api/v1/public/waitlist/leave/${leave}`)
      .set('X-Forwarded-For', ip(8));
    const again = await request(server)
      .post(`/api/v1/public/waitlist/leave/${leave}`)
      .set('X-Forwarded-For', ip(8));

    expect(view.body.data).toMatchObject({ status: 'WAITING', title: 'Intro call' });
    expect(left.body).toMatchObject({ data: { status: 'LEFT' } });
    expect(again.status).toBe(200);
  });

  it('a removed offer frees its hold', async () => {
    const { entry } = await offered();
    const client = await authClient(app(), ip(200));
    await client.post('/api/v1/auth/login', { email: owner.email, password: ownerPassword });

    const res = await client.delete(`/api/v1/event-types/${event.id}/waitlist/${entry.id}`);

    expect(res.status).toBe(204);
    expect(await prisma.slotHold.count({ where: { sourceId: entry.id, releasedAt: null } })).toBe(
      0,
    );
    expect((await book()).status).toBe(201);
  });
});

describe('the owner', () => {
  async function owned() {
    const client = await authClient(app(), ip(210));
    await client.post('/api/v1/auth/login', { email: owner.email, password: ownerPassword });
    return client;
  }

  it('lists the event’s waitlist', async () => {
    await fill();
    await join();

    const res = await (await owned()).get(`/api/v1/event-types/${event.id}/waitlist`);

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([
      expect.objectContaining({
        position: 1,
        status: 'WAITING',
        email: 'sam@example.com',
        target: { type: 'SLOT', startUtc: TEN, endUtc: '2026-10-05T10:30:00Z' },
      }),
    ]);
  });

  it('offers a free time now, and refuses while it is still taken', async () => {
    const filled = await fill();
    await join();
    const entry = await prisma.waitlistEntry.findFirstOrThrow();
    const client = await owned();

    const taken = await client.post(
      `/api/v1/event-types/${event.id}/waitlist/${entry.id}/offer`,
      {},
    );
    await prisma.booking.update({
      where: { id: filled.id },
      data: { status: 'CANCELLED', cancelledAt: new Date(NOW), cancelledBy: 'owner' },
    });
    const freed = await client.post(
      `/api/v1/event-types/${event.id}/waitlist/${entry.id}/offer`,
      {},
    );

    expect(taken.status).toBe(409);
    expect(freed.status).toBe(202);
  });

  it('ends a deleted event’s waitlist and frees its offers', async () => {
    const { entry } = await offered();

    const res = await (await owned()).delete(`/api/v1/event-types/${event.id}`);

    expect(res.status).toBe(204);
    expect((await prisma.waitlistEntry.findUniqueOrThrow({ where: { id: entry.id } })).status).toBe(
      'LEFT',
    );
    expect(await prisma.slotHold.count({ where: { sourceId: entry.id, releasedAt: null } })).toBe(
      0,
    );
  });
});
