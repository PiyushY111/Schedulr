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

import { authClient } from '../../../../__tests__/auth-client';
import type { AuthClient } from '../../../../__tests__/auth-client';
import { appWith, testEnv } from '../../../../__tests__/helpers';
import { fixedClock } from '../../../../lib/clock';
import { CSRF_HEADER } from '../../../../middleware/csrf';

/**
 * Phase 12 M1: each group attendee cancels or moves their own seat through their own link; the
 * owner can give any seat back. Real Postgres and Redis over HTTP.
 */
const NOW = fromIsoUtc('2026-10-01T12:00:00Z');
const PASSWORD = 'violet-teapot-orbit-42';
const at = (hour: number) => `2026-10-05T${String(hour).padStart(2, '0')}:00:00Z`;

let prisma: PrismaClient;
let redis: Redis;
let server: Server;
let username: string;
let ownerId: string;
let ownerEmail: string;
let group: EventType;
let ip = 0;

const nextIp = () => `198.19.${String(Math.floor(ip / 250) % 250)}.${String((ip += 1) % 250)}`;
const tokenOf = (url: string) => url.split('/').at(-1) ?? '';
const icsTokenOf = (url: string) => new URL(url).searchParams.get('token') ?? '';

async function join(startUtc: string, name: string) {
  const res = await request(server)
    .post(`/api/v1/public/bookings/${username}/${group.slug}`)
    .set('X-Forwarded-For', nextIp())
    .set('Idempotency-Key', randomUUID())
    .send({
      startUtc,
      durationMin: 60,
      timeZone: 'Asia/Kolkata',
      form: { name, email: `${name.toLowerCase().replace(/\s+/g, '.')}@example.com` },
    });
  expect(res.status).toBe(201);
  return {
    uid: res.body.data.uid as string,
    manage: tokenOf(res.body.data.manageUrl as string),
    ics: icsTokenOf(res.body.data.icsUrl as string),
  };
}

const cancelSeat = (token: string, reason?: string) =>
  request(server)
    .post(`/api/v1/public/manage/${token}/cancel`)
    .set('X-Forwarded-For', nextIp())
    .send(reason === undefined ? {} : { reason });

const move = (token: string, startUtc: string, key = randomUUID()) =>
  request(server)
    .post(`/api/v1/public/manage/${token}/reschedule`)
    .set('X-Forwarded-For', nextIp())
    .set('Idempotency-Key', key)
    .send({ startUtc, timeZone: 'Europe/Berlin' });

const sessionAt = (startUtc: string) =>
  prisma.booking.findFirst({
    where: { eventTypeId: group.id, startUtc: new Date(startUtc), seatLimit: { not: null } },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      status: true,
      seatsTaken: true,
      attendees: { select: { name: true, status: true }, orderBy: { createdAt: 'asc' } },
    },
  });

const outbox = (type: string) =>
  prisma.domainEvent.findMany({ where: { type }, orderBy: { createdAt: 'asc' } });

beforeAll(async () => {
  prisma = createPrismaClient({ url: inject('databaseUrl'), maxConnections: 10 });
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
  const { user } = await createOwner(prisma, { name: 'Group Host', password: PASSWORD });
  ({ id: ownerId, username, email: ownerEmail } = user);
  await createSchedule(prisma, ownerId, {
    isDefault: true,
    rules: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, startMinute: 540, endMinute: 1020 })),
  });
  group = await createEventType(prisma, ownerId, {
    title: 'Workshop',
    kind: 'GROUP',
    durations: [60],
    defaultDuration: 60,
    settings: {
      minNoticeMin: 0,
      windowType: 'INDEFINITE',
      windowRollingDays: null,
      seatLimit: 3,
      showAttendees: true,
    },
  });
});

describe('an attendee’s own manage link', () => {
  it('shows the session as theirs alone, in their zone', async () => {
    await join(at(10), 'Ann Lee');
    const bob = await join(at(10), 'Bob Ray');

    const res = await request(server)
      .get(`/api/v1/public/manage/${bob.manage}`)
      .set('X-Forwarded-For', nextIp())
      .expect(200);

    expect(res.body.data).toMatchObject({ status: 'CONFIRMED', canCancel: true });
  });

  it('gives only their seat back; the session goes on', async () => {
    const ann = await join(at(10), 'Ann Lee');
    await join(at(10), 'Bob Ray');

    const res = await cancelSeat(ann.manage, 'Ill').expect(200);

    expect(res.body.data.status).toBe('CANCELLED');
    const session = await sessionAt(at(10));
    expect(session).toMatchObject({ status: 'CONFIRMED', seatsTaken: 1 });
    expect(session?.attendees.map((a) => a.status)).toEqual(['CANCELLED', 'CONFIRMED']);
    expect((await outbox('booking.attendee-cancelled'))[0]?.payload).toMatchObject({
      sessionCancelled: false,
      cancelledBy: 'invitee',
    });
  });

  it('is idempotent: cancelling twice changes nothing', async () => {
    const ann = await join(at(10), 'Ann Lee');
    await join(at(10), 'Bob Ray');
    await cancelSeat(ann.manage).expect(200);

    // The manage link is revoked with the seat, so the second try is a 404, never a second refund.
    await cancelSeat(ann.manage).expect(404);

    expect((await sessionAt(at(10)))?.seatsTaken).toBe(1);
  });

  it('cancels the session with its last seat (D2)', async () => {
    const ann = await join(at(10), 'Ann Lee');

    await cancelSeat(ann.manage).expect(200);

    expect(await sessionAt(at(10))).toMatchObject({ status: 'CANCELLED', seatsTaken: 0 });
    expect((await outbox('booking.attendee-cancelled'))[0]?.payload).toMatchObject({
      sessionCancelled: true,
    });
  });

  it('frees the seat for someone else', async () => {
    const people = [];
    for (const name of ['Ann Lee', 'Bob Ray', 'Cat Moe']) people.push(await join(at(10), name));
    await cancelSeat(people[0]?.manage ?? '').expect(200);

    await join(at(10), 'Dan Fox');

    expect((await sessionAt(at(10)))?.seatsTaken).toBe(3);
  });

  it('serves an .ics with only this attendee', async () => {
    await join(at(10), 'Ann Lee');
    const bob = await join(at(10), 'Bob Ray');

    const res = await request(server)
      .get(`/api/v1/public/bookings/${bob.uid}/ics`)
      .query({ token: bob.ics })
      .expect(200);

    expect(res.text).toContain('bob.ray@example.com');
    expect(res.text).not.toContain('ann.lee@example.com');
  });
});

describe('moving a seat to another time', () => {
  it('moves the attendee into the session at the new time, opening it', async () => {
    const ann = await join(at(10), 'Ann Lee');
    await join(at(10), 'Bob Ray');

    const res = await move(ann.manage, at(14)).expect(201);

    expect(res.body.data).toMatchObject({ startUtc: at(14), timeZone: 'Europe/Berlin' });
    expect(await sessionAt(at(10))).toMatchObject({ seatsTaken: 1 });
    expect(await sessionAt(at(14))).toMatchObject({ status: 'CONFIRMED', seatsTaken: 1 });
    const [moved] = await outbox('booking.attendee-moved');
    expect(moved?.payload).toMatchObject({ previousSessionCancelled: false });
    // The old link is spent; the new one manages the new seat.
    await request(server)
      .get(`/api/v1/public/manage/${ann.manage}`)
      .set('X-Forwarded-For', nextIp())
      .expect(404);
    const fresh = tokenOf(res.body.data.manageUrl as string);
    await request(server)
      .get(`/api/v1/public/manage/${fresh}`)
      .set('X-Forwarded-For', nextIp())
      .expect(200);
  });

  it('joins an existing session and cancels the one it emptied', async () => {
    const ann = await join(at(10), 'Ann Lee');
    await join(at(14), 'Bob Ray');

    await move(ann.manage, at(14)).expect(201);

    expect(await sessionAt(at(10))).toMatchObject({ status: 'CANCELLED', seatsTaken: 0 });
    expect(await sessionAt(at(14))).toMatchObject({ seatsTaken: 2 });
    expect((await outbox('booking.attendee-moved'))[0]?.payload).toMatchObject({
      previousSessionCancelled: true,
    });
  });

  it('may move onto time its own emptied session held', async () => {
    const ann = await join(at(10), 'Ann Lee');
    await prisma.eventTypeSettings.update({
      where: { eventTypeId: group.id },
      data: { slotStepMin: 30 },
    });

    await move(ann.manage, '2026-10-05T10:30:00Z').expect(201);

    expect(await sessionAt('2026-10-05T10:30:00Z')).toMatchObject({ seatsTaken: 1 });
  });

  it('refuses a full session with SEATS_FULL and keeps the old seat', async () => {
    const ann = await join(at(10), 'Ann Lee');
    for (const name of ['Bob Ray', 'Cat Moe', 'Dan Fox']) await join(at(14), name);

    const res = await move(ann.manage, at(14));

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('SEATS_FULL');
    expect(await sessionAt(at(10))).toMatchObject({ status: 'CONFIRMED', seatsTaken: 1 });
  });

  it('refuses the time they already have', async () => {
    const ann = await join(at(10), 'Ann Lee');

    const res = await move(ann.manage, at(10));

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CONFLICT');
  });

  it('applies the reschedule limit per attendee', async () => {
    await prisma.eventTypeSettings.update({
      where: { eventTypeId: group.id },
      data: { maxReschedules: 1 },
    });
    const ann = await join(at(10), 'Ann Lee');
    const first = await move(ann.manage, at(14)).expect(201);

    const res = await move(tokenOf(first.body.data.manageUrl as string), at(15));

    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({
      code: 'POLICY_VIOLATION',
      details: { rule: 'max_reschedules' },
    });
  });

  it('answers a retried move with the same result', async () => {
    const ann = await join(at(10), 'Ann Lee');
    await join(at(10), 'Bob Ray');
    const key = randomUUID();
    const first = await move(ann.manage, at(14), key).expect(201);

    const retry = await move(ann.manage, at(14), key).expect(201);

    expect(retry.body.data.manageUrl).toBe(first.body.data.manageUrl);
    expect(await sessionAt(at(14))).toMatchObject({ seatsTaken: 1 });
  });

  it('two attendees swapping sessions at once finish without a deadlock', async () => {
    const ann = await join(at(10), 'Ann Lee');
    await join(at(10), 'Bob Ray');
    const cat = await join(at(14), 'Cat Moe');
    await join(at(14), 'Dan Fox');

    const [a, c] = await Promise.all([move(ann.manage, at(14)), move(cat.manage, at(10))]);

    expect([a.status, c.status]).toEqual([201, 201]);
    expect(await sessionAt(at(10))).toMatchObject({ seatsTaken: 2 });
    expect(await sessionAt(at(14))).toMatchObject({ seatsTaken: 2 });
  });
});

describe('the owner and group sessions', () => {
  let owner: AuthClient;

  beforeEach(async () => {
    owner = await authClient(appWith({ env: testEnv(), prisma, redis, clock: fixedClock(NOW) }));
    await owner.post('/api/v1/auth/login', { email: ownerEmail, password: PASSWORD });
  });

  it('sees the seats and every attendee with their status and answers', async () => {
    const ann = await join(at(10), 'Ann Lee');
    await join(at(10), 'Bob Ray');
    await cancelSeat(ann.manage).expect(200);

    const res = await owner.get(`/api/v1/bookings/${ann.uid}`);

    expect(res.status).toBe(200);
    expect(res.body.data.seats).toEqual({ limit: 3, taken: 1 });
    expect(res.body.data.invitee.name).toBe('Bob Ray');
    expect(
      res.body.data.attendees.map((a: { name: string; status: string }) => [a.name, a.status]),
    ).toEqual([
      ['Ann Lee', 'CANCELLED'],
      ['Bob Ray', 'CONFIRMED'],
    ]);
  });

  it('gives one attendee’s seat back', async () => {
    const ann = await join(at(10), 'Ann Lee');
    await join(at(10), 'Bob Ray');
    const detail = await owner.get(`/api/v1/bookings/${ann.uid}`);
    const annId = (detail.body.data.attendees as { id: string; name: string }[]).find(
      (a) => a.name === 'Ann Lee',
    )?.id;

    const res = await owner.post(`/api/v1/bookings/${ann.uid}/attendees/${annId ?? ''}/cancel`, {
      reason: 'Moved to a later cohort',
    });

    expect(res.status).toBe(200);
    expect(res.body.data.seats).toEqual({ limit: 3, taken: 1 });
    expect((await outbox('booking.attendee-cancelled'))[0]?.payload).toMatchObject({
      cancelledBy: 'owner',
    });
  });

  it('cannot cancel a seat through another session’s uid', async () => {
    const ann = await join(at(10), 'Ann Lee');
    const bob = await join(at(14), 'Bob Ray');
    const detail = await owner.get(`/api/v1/bookings/${ann.uid}`);
    const annId = (detail.body.data.attendees as { id: string }[])[0]?.id ?? '';

    const res = await owner.post(`/api/v1/bookings/${bob.uid}/attendees/${annId}/cancel`, {});

    expect(res.status).toBe(404);
  });

  it('cancels the whole session for everyone', async () => {
    const ann = await join(at(10), 'Ann Lee');
    await join(at(10), 'Bob Ray');

    const res = await owner.post(`/api/v1/bookings/${ann.uid}/cancel`, {});

    expect(res.status).toBe(200);
    expect(await sessionAt(at(10))).toMatchObject({ status: 'CANCELLED' });
    // The time opens up for a new session.
    await join(at(10), 'Cat Moe');
  });

  it('cannot ask a whole group to reschedule or resend to "the invitee"', async () => {
    const ann = await join(at(10), 'Ann Lee');

    const reschedule = await owner.post(`/api/v1/bookings/${ann.uid}/request-reschedule`, {});
    const resend = await owner.post(`/api/v1/bookings/${ann.uid}/resend-confirmation`, {
      audience: 'invitee',
    });

    expect(reschedule.status).toBe(409);
    expect(resend.status).toBe(409);
  });

  it('books someone into the session from the owner side', async () => {
    await join(at(10), 'Ann Lee');

    const res = await owner.agent
      .post('/api/v1/bookings')
      .set('X-Forwarded-For', '203.0.113.10')
      .set(CSRF_HEADER, owner.csrfToken)
      .set('Idempotency-Key', randomUUID())
      .send({
        eventTypeId: group.id,
        startUtc: at(10),
        durationMin: 60,
        timeZone: 'UTC',
        form: { name: 'Eve Ash', email: 'eve@example.com' },
      });

    expect(res.status).toBe(201);
    expect((await sessionAt(at(10)))?.seatsTaken).toBe(2);
  });
});

describe('public: who already joined', () => {
  it('lists first names only for an event that shows its attendees', async () => {
    await join(at(10), 'Ann Lee');
    await join(at(10), 'Bob Ray');

    const res = await request(server)
      .get(`/api/v1/public/${username}/${group.slug}/attendees`)
      .query({ startUtc: at(10) })
      .expect(200);

    expect(res.body.data).toEqual({ firstNames: ['Ann', 'Bob'] });
  });

  it('is a 404 when the event keeps attendees private', async () => {
    await prisma.eventTypeSettings.update({
      where: { eventTypeId: group.id },
      data: { showAttendees: false },
    });
    await join(at(10), 'Ann Lee');

    await request(server)
      .get(`/api/v1/public/${username}/${group.slug}/attendees`)
      .query({ startUtc: at(10) })
      .expect(404);
  });

  it('tells the booking page the event is a group', async () => {
    const res = await request(server).get(`/api/v1/public/${username}/${group.slug}`).expect(200);

    expect(res.body.data.event.seats).toEqual({ limit: 3, showAttendees: true });
  });
});
