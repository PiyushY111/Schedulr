import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';

import { Redis } from 'ioredis';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { EventType, PrismaClient } from '@scheduler/db';
import { fromIsoUtc } from '@scheduler/scheduling';
import {
  createBooking,
  createEventType,
  createOwner,
  createSchedule,
  flushTestRedis,
  truncateAll,
} from '@scheduler/testing';

import { appWith, testEnv } from '../../../../__tests__/helpers';
import { fixedClock } from '../../../../lib/clock';

/**
 * Phase 12 M1 "seat limits hold under load": real Postgres and Redis, the real app over HTTP, a
 * pool big enough that the joins truly overlap in the database.
 */

/** Thursday 2026-10-01 12:00 UTC; the sessions are on Monday 10-05 (UTC host, Mon–Fri 09–17). */
const NOW = fromIsoUtc('2026-10-01T12:00:00Z');
const SLOT = '2026-10-05T10:00:00Z';
const SEATS = 5;
const POOL_SIZE = 25;

let prisma: PrismaClient;
let redis: Redis;
let server: Server;
let hostId: string;
let username: string;
let group: EventType;
let round = 0;

interface ErrorBody {
  error?: { code: string };
}

const OPEN = { minNoticeMin: 0, windowType: 'INDEFINITE' as const, windowRollingDays: null };

/** Each joiner comes from its own address (the per-IP limit is not what is tested here). */
function join(
  index: number,
  {
    startUtc = SLOT,
    key = randomUUID(),
    email = `p${String(index)}@test.dev`,
    name = `Joiner ${String(index)}`,
  } = {},
) {
  return request(server)
    .post(`/api/v1/public/bookings/${username}/${group.slug}`)
    .set('X-Forwarded-For', `198.51.${String(round % 250)}.${String(index + 1)}`)
    .set('Idempotency-Key', key)
    .set('X-Hold-Session', randomUUID())
    .send({ startUtc, durationMin: 60, timeZone: 'Asia/Kolkata', form: { name, email } });
}

const sessionsAt = (startUtc: string) =>
  prisma.booking.findMany({
    where: { hostId, startUtc: new Date(startUtc), status: { in: ['CONFIRMED', 'PENDING'] } },
    select: {
      id: true,
      seatLimit: true,
      seatsTaken: true,
      attendees: { select: { status: true } },
    },
  });

const slotsOn = async (date: string) =>
  (
    await request(server)
      .get(`/api/v1/public/${username}/${group.slug}/slots`)
      .query({ from: date, to: date, tz: 'UTC' })
  ).body.data.days[0]?.slots as { start: string; seatsLeft?: number }[] | undefined;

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
  const { user } = await createOwner(prisma, { name: 'Group Host' });
  ({ id: hostId, username } = user);
  await createSchedule(prisma, hostId, {
    isDefault: true,
    rules: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, startMinute: 540, endMinute: 1020 })),
  });
  group = await createEventType(prisma, hostId, {
    title: 'Workshop',
    kind: 'GROUP',
    durations: [60],
    defaultDuration: 60,
    settings: { ...OPEN, seatLimit: SEATS },
  });
});

describe('joining a group session (real database)', () => {
  it('20 parallel joins on a 5-seat slot → exactly 5 attendees and 15 × SEATS_FULL', async () => {
    const responses = await Promise.all(Array.from({ length: 20 }, (_, i) => join(i)));

    expect(responses.filter((res) => res.status === 201)).toHaveLength(SEATS);
    const refused = responses.filter((res) => res.status !== 201);
    expect(refused.map((res) => [res.status, (res.body as ErrorBody).error?.code])).toEqual(
      Array.from({ length: 15 }, () => [409, 'SEATS_FULL']),
    );
    const sessions = await sessionsAt(SLOT);
    expect(sessions).toHaveLength(1);
    expect(sessions[0]?.seatsTaken).toBe(SEATS);
    expect(sessions[0]?.attendees.filter((a) => a.status === 'CONFIRMED')).toHaveLength(SEATS);
  });

  it('10 parallel first joiners on an empty slot → exactly one session', async () => {
    await prisma.eventTypeSettings.update({
      where: { eventTypeId: group.id },
      data: { seatLimit: 10 },
    });

    const responses = await Promise.all(Array.from({ length: 10 }, (_, i) => join(i)));

    expect(responses.map((res) => res.status)).toEqual(Array.from({ length: 10 }, () => 201));
    const sessions = await sessionsAt(SLOT);
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({ seatLimit: 10, seatsTaken: 10 });
  });

  it('opens the session with booking.created, then announces each joiner', async () => {
    await join(0).expect(201);
    await join(1).expect(201);

    const events = await prisma.domainEvent.findMany({
      orderBy: { createdAt: 'asc' },
      select: { type: true, payload: true },
    });
    expect(events.map((event) => event.type)).toEqual([
      'booking.created',
      'booking.attendee-added',
    ]);
    expect(events[1]?.payload).toMatchObject({ attendeeId: expect.any(String), version: 3 });
  });

  it('keeps the seat limit the session was opened with', async () => {
    await join(0).expect(201);
    await prisma.eventTypeSettings.update({
      where: { eventTypeId: group.id },
      data: { seatLimit: 2 },
    });

    await join(1).expect(201);
    await join(2).expect(201);

    expect((await sessionsAt(SLOT))[0]).toMatchObject({ seatLimit: SEATS, seatsTaken: 3 });
  });

  it('refuses the join with SLOT_TAKEN when the host became busy', async () => {
    const other = await createEventType(prisma, hostId, { settings: OPEN });
    await createBooking(
      prisma,
      { hostId, eventTypeId: other.id },
      { startUtc: new Date('2026-10-05T10:30:00Z') },
    );

    const res = await join(0);

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('SLOT_TAKEN');
  });

  it('does not take a second seat when a join is replayed with its key', async () => {
    const key = randomUUID();
    const first = await join(0, { key }).expect(201);

    const replay = await join(0, { key }).expect(201);

    expect(replay.body.data.uid).toBe(first.body.data.uid);
    expect((await sessionsAt(SLOT))[0]?.seatsTaken).toBe(1);
  });

  it('refuses the same email twice in one session', async () => {
    await join(0, { email: 'same@test.dev' }).expect(201);

    const res = await join(1, { email: 'SAME@test.dev' });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CONFLICT');
    expect((await sessionsAt(SLOT))[0]?.seatsTaken).toBe(1);
  });

  it('answers each joiner in their own time zone, with their own manage link', async () => {
    const first = await join(0).expect(201);
    const second = await request(server)
      .post(`/api/v1/public/bookings/${username}/${group.slug}`)
      .set('X-Forwarded-For', '198.51.100.77')
      .set('Idempotency-Key', randomUUID())
      .send({
        startUtc: SLOT,
        durationMin: 60,
        timeZone: 'Europe/Berlin',
        form: { name: 'Berlin', email: 'b@test.dev' },
      })
      .expect(201);

    expect(second.body.data.uid).toBe(first.body.data.uid);
    expect(second.body.data.timeZone).toBe('Europe/Berlin');
    expect(second.body.data.manageUrl).not.toBe(first.body.data.manageUrl);
    const tokens = await prisma.bookingToken.findMany({ select: { attendeeId: true } });
    expect(tokens).toHaveLength(4);
    expect(tokens.every((token) => token.attendeeId !== null)).toBe(true);
  });

  it('shows the seats left in the slots and hides a full session', async () => {
    await join(0).expect(201);
    await join(1).expect(201);

    const before = await slotsOn('2026-10-05');
    expect(before?.find((slot) => slot.start === SLOT)?.seatsLeft).toBe(SEATS - 2);
    expect(before?.find((slot) => slot.start === '2026-10-05T12:00:00Z')?.seatsLeft).toBe(SEATS);
    // The session blocks overlapping starts like any meeting.
    expect(before?.some((slot) => slot.start === '2026-10-05T10:30:00Z')).toBe(false);

    await Promise.all([2, 3, 4].map((i) => join(i).expect(201)));

    const after = await slotsOn('2026-10-05');
    expect(after?.some((slot) => slot.start === SLOT)).toBe(false);
  });

  it('offers the alternatives that still have seats with SEATS_FULL', async () => {
    await Promise.all(Array.from({ length: SEATS }, (_, i) => join(i).expect(201)));

    const res = await join(SEATS);

    expect(res.status).toBe(409);
    expect(res.body.error.details.nextSlots[0]).toEqual({
      startUtc: '2026-10-05T11:00:00Z',
      endUtc: '2026-10-05T12:00:00Z',
    });
  });
});
