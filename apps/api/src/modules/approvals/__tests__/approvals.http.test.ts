import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';

import { Redis } from 'ioredis';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { EventType, PrismaClient } from '@scheduler/db';
import { fromIsoUtc } from '@scheduler/scheduling';
import {
  createTokenCipher,
  DEV_TOKEN_ENCRYPTION_KEY_ID,
  DEV_TOKEN_ENCRYPTION_KEYS,
  parseKeyring,
} from '@scheduler/shared/crypto';
import {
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

/**
 * Phase 12 M2 over HTTP: approval-required events book requests that hold the time until the
 * owner approves or declines them (in the app, in bulk, or with the one-click email links), or
 * they expire. Real Postgres and Redis.
 */
const NOW = fromIsoUtc('2026-10-01T12:00:00Z');
const HOUR = 3_600_000;
const PASSWORD = 'violet-teapot-orbit-42';
const WEB = 'http://localhost:5173';
const at = (hour: number) => `2026-10-05T${String(hour).padStart(2, '0')}:00:00Z`;
const cipher = createTokenCipher(
  parseKeyring(DEV_TOKEN_ENCRYPTION_KEYS, DEV_TOKEN_ENCRYPTION_KEY_ID),
);

let prisma: PrismaClient;
let redis: Redis;
let server: Server;
let owner: AuthClient;
let ownerId: string;
let username: string;
let event: EventType;
let ip = 0;

const nextIp = () => `198.20.${String(Math.floor(ip / 250) % 250)}.${String((ip += 1) % 250)}`;
const app = () => appWith({ env: testEnv(), prisma, redis, clock: fixedClock(NOW) });

function book(startUtc: string, name = 'Priya Shah', slug = event.slug) {
  return request(server)
    .post(`/api/v1/public/bookings/${username}/${slug}`)
    .set('X-Forwarded-For', nextIp())
    .set('Idempotency-Key', randomUUID())
    .send({
      startUtc,
      durationMin: 30,
      timeZone: 'Asia/Kolkata',
      form: { name, email: `${name.split(' ')[0]?.toLowerCase() ?? 'x'}@example.com` },
    });
}

const bookingAt = (startUtc: string) =>
  prisma.booking.findFirstOrThrow({
    where: { hostId: ownerId, startUtc: new Date(startUtc) },
    orderBy: { createdAt: 'desc' },
  });

const outbox = (type: string) =>
  prisma.domainEvent.findMany({ where: { type }, orderBy: { createdAt: 'asc' } });

/** The raw approve / decline tokens of the latest request (as the owner's email has them). */
async function linkTokens() {
  const [event] = await prisma.domainEvent.findMany({
    where: { type: 'booking.requested' },
    orderBy: { createdAt: 'desc' },
    take: 1,
  });
  const payload = event?.payload as { bookingId: string; approve: string; decline: string };
  return {
    approve: cipher.decrypt(payload.approve, `booking:${payload.bookingId}:approve`),
    decline: cipher.decrypt(payload.decline, `booking:${payload.bookingId}:decline`),
  };
}

const viewLink = (token: string) =>
  request(server).get(`/api/v1/public/approvals/${token}`).set('X-Forwarded-For', nextIp());
const useLink = (token: string, body: object = {}, origin: string | null = WEB) => {
  const call = request(server)
    .post(`/api/v1/public/approvals/${token}`)
    .set('X-Forwarded-For', nextIp());
  return (origin === null ? call : call.set('Origin', origin)).send(body);
};

const slotsOn = async (date: string) =>
  (
    (
      await request(server)
        .get(`/api/v1/public/${username}/${event.slug}/slots`)
        .query({ from: date, to: date, tz: 'UTC' })
    ).body.data.days[0]?.slots as { start: string }[] | undefined
  )?.map((slot) => slot.start) ?? [];

beforeAll(async () => {
  prisma = createPrismaClient({ url: inject('databaseUrl') });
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
  const { user } = await createOwner(prisma, { name: 'Asha Rao', password: PASSWORD });
  ({ id: ownerId, username } = user);
  await createSchedule(prisma, ownerId, {
    isDefault: true,
    rules: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, startMinute: 540, endMinute: 1020 })),
  });
  event = await createEventType(prisma, ownerId, {
    title: 'Intro',
    settings: {
      minNoticeMin: 0,
      windowType: 'INDEFINITE',
      windowRollingDays: null,
      requiresApproval: true,
      approvalExpiryHours: 24,
    },
  });
  owner = await authClient(app());
  await owner.post('/api/v1/auth/login', { email: user.email, password: PASSWORD });
});

describe('a request', () => {
  it('answers "PENDING", holds the time until the owner decides, and announces itself', async () => {
    const res = await book(at(10));

    expect(res.status).toBe(201);
    expect(res.body.data.status).toBe('PENDING');
    expect(await bookingAt(at(10))).toMatchObject({
      status: 'PENDING',
      approvalExpiresAt: new Date(NOW + 24 * HOUR),
    });
    const [requested] = await outbox('booking.requested');
    expect(requested?.payload).toMatchObject({ expiresAt: NOW + 24 * HOUR });
    expect(await outbox('booking.created')).toEqual([]);
    expect(await slotsOn('2026-10-05')).not.toContain(at(10));
    const second = await book(at(10), 'Sam Lee');
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe('SLOT_TAKEN');
  });

  it('tells the booking page the event takes requests', async () => {
    const res = await request(server).get(`/api/v1/public/${username}/${event.slug}`).expect(200);

    expect(res.body.data.event.requiresApproval).toBe(true);
  });

  it('can be withdrawn by the invitee through their manage link', async () => {
    const res = await book(at(10));
    const token = (res.body.data.manageUrl as string).split('/').at(-1) ?? '';

    const view = await request(server)
      .get(`/api/v1/public/manage/${token}`)
      .set('X-Forwarded-For', nextIp())
      .expect(200);
    const cancel = await request(server)
      .post(`/api/v1/public/manage/${token}/cancel`)
      .set('X-Forwarded-For', nextIp())
      .send({})
      .expect(200);

    expect(view.body.data).toMatchObject({
      status: 'PENDING',
      canCancel: true,
      canReschedule: false,
    });
    expect(cancel.body.data.status).toBe('CANCELLED');
    expect(await slotsOn('2026-10-05')).toContain(at(10));
  });
});

describe('the owner decides in the app', () => {
  it('approves: CONFIRMED, fresh links, booking.created; a second decision is a 409', async () => {
    const created = await book(at(10));
    const { uid } = created.body.data as { uid: string };

    const res = await owner.post(`/api/v1/bookings/${uid}/approve`, {});
    const again = await owner.post(`/api/v1/bookings/${uid}/decline`, {});

    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('CONFIRMED');
    expect(again.status).toBe(409);
    const booking = await bookingAt(at(10));
    expect(booking).toMatchObject({ status: 'CONFIRMED', decidedBy: 'owner' });
    expect((await outbox('booking.created'))[0]?.payload).toMatchObject({
      bookingId: booking.id,
      links: { manage: expect.any(String), ics: expect.any(String) },
    });
    // The request's links are spent; the invitee's old manage link was rotated.
    const live = await prisma.bookingToken.findMany({ where: { revokedAt: null } });
    expect(live.map((token) => token.purpose).sort()).toEqual(['ICS', 'MANAGE']);
    const oldManage = (created.body.data.manageUrl as string).split('/').at(-1) ?? '';
    await request(server)
      .get(`/api/v1/public/manage/${oldManage}`)
      .set('X-Forwarded-For', nextIp())
      .expect(404);
  });

  it('declines with a note: DECLINED, the time is free, booking.declined carries the note', async () => {
    const { uid } = (await book(at(10))).body.data as { uid: string };

    const res = await owner.post(`/api/v1/bookings/${uid}/decline`, { reason: 'Fully booked' });

    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('DECLINED');
    expect((await outbox('booking.declined'))[0]?.payload).toMatchObject({
      reason: 'DECLINED',
      message: 'Fully booked',
    });
    expect(await slotsOn('2026-10-05')).toContain(at(10));
  });

  it('expires a request past its time instead of approving it (410)', async () => {
    const { uid } = (await book(at(10))).body.data as { uid: string };
    await prisma.booking.updateMany({
      where: { uid },
      data: { approvalExpiresAt: new Date(NOW - 1) },
    });

    const res = await owner.post(`/api/v1/bookings/${uid}/approve`, {});

    expect(res.status).toBe(410);
    expect(res.body.error.code).toBe('APPROVAL_EXPIRED');
    expect((await bookingAt(at(10))).status).toBe('EXPIRED');
    expect((await outbox('booking.declined'))[0]?.payload).toMatchObject({ reason: 'EXPIRED' });
  });

  it('decides in bulk, one result per item', async () => {
    const first = (await book(at(10))).body.data.uid as string;
    const second = (await book(at(11), 'Sam Lee')).body.data.uid as string;
    await owner.post(`/api/v1/bookings/${second}/decline`, {});

    const res = await owner.post('/api/v1/bookings/approvals', {
      action: 'approve',
      items: [{ uid: first }, { uid: second }, { uid: 'NoSuchBookingUid000000' }],
    });

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([
      { uid: first, ok: true },
      { uid: second, ok: false, code: 'CONFLICT' },
      { uid: 'NoSuchBookingUid000000', ok: false, code: 'NOT_FOUND' },
    ]);
  });

  it('lists requests in the Pending tab with their expiry', async () => {
    await book(at(10));

    const res = await owner.get('/api/v1/bookings?tab=pending');

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0]).toMatchObject({
      status: 'PENDING',
      approvalExpiresAt: new Date(NOW + 24 * HOUR).toISOString().replace('.000', ''),
    });
    expect(res.body.meta.counts.pending).toBe(1);
  });
});

describe('the one-click links in the owner’s email', () => {
  it('GET shows what the link would do and changes nothing', async () => {
    await book(at(10));
    const { approve } = await linkTokens();
    const before = await bookingAt(at(10));

    const res = await viewLink(approve).expect(200);

    expect(res.body.data).toMatchObject({
      action: 'approve',
      status: 'PENDING',
      inviteeName: 'Priya Shah',
      startUtc: at(10),
    });
    expect(await bookingAt(at(10))).toEqual(before);
    expect(await prisma.bookingEvent.count({ where: { type: 'APPROVED' } })).toBe(0);
  });

  it('POST from the app approves once; the decline link is then spent too', async () => {
    await book(at(10));
    const { approve, decline } = await linkTokens();

    const res = await useLink(approve).expect(200);
    const replay = await useLink(approve);
    const other = await useLink(decline);

    expect(res.body.data.status).toBe('CONFIRMED');
    expect(replay.status).toBe(409);
    expect(other.status).toBe(409);
    expect(other.body.error.details).toEqual({ status: 'CONFIRMED' });
    expect((await viewLink(decline).expect(200)).body.data.status).toBe('CONFIRMED');
  });

  it('declines with a note from the confirm page', async () => {
    await book(at(10));
    const { decline } = await linkTokens();

    const res = await useLink(decline, { reason: 'Away that week' }).expect(200);

    expect(res.body.data.status).toBe('DECLINED');
    expect((await outbox('booking.declined'))[0]?.payload).toMatchObject({
      message: 'Away that week',
    });
  });

  it('refuses a POST from another site, and unknown tokens', async () => {
    await book(at(10));
    const { approve } = await linkTokens();

    const foreign = await useLink(approve, {}, 'https://evil.example');
    const missing = await useLink(approve, {}, null);
    const unknown = await viewLink('not-a-real-token');

    expect(foreign.status).toBe(403);
    expect(missing.status).toBe(403);
    expect(unknown.status).toBe(410);
    expect(unknown.body.error.code).toBe('LINK_INVALID');
    expect((await bookingAt(at(10))).status).toBe('PENDING');
  });

  it('says APPROVAL_EXPIRED for an expired request', async () => {
    await book(at(10));
    const { approve } = await linkTokens();
    await prisma.booking.updateMany({ data: { approvalExpiresAt: new Date(NOW - 1) } });

    const res = await useLink(approve);

    expect(res.status).toBe(410);
    expect(res.body.error.code).toBe('APPROVAL_EXPIRED');
  });
});

describe('group requests (D1: per attendee)', () => {
  let group: EventType;

  beforeEach(async () => {
    group = await createEventType(prisma, ownerId, {
      title: 'Workshop',
      kind: 'GROUP',
      settings: {
        minNoticeMin: 0,
        windowType: 'INDEFINITE',
        windowRollingDays: null,
        seatLimit: 3,
        requiresApproval: true,
      },
    });
  });

  const session = () =>
    prisma.booking.findFirstOrThrow({
      where: { eventTypeId: group.id },
      include: { attendees: { orderBy: { createdAt: 'asc' } } },
    });

  it('a pending attendee takes a seat; approving the first confirms the session', async () => {
    const first = await book(at(10), 'Ann Lee', group.slug);
    await book(at(10), 'Bob Ray', group.slug);
    const waiting = await session();

    expect(first.body.data.status).toBe('PENDING');
    expect(waiting).toMatchObject({ status: 'PENDING', seatsTaken: 2 });
    const ann = waiting.attendees[0]?.id ?? '';
    const res = await owner.post(`/api/v1/bookings/${waiting.uid}/attendees/${ann}/approve`, {});

    expect(res.status).toBe(200);
    expect(await session()).toMatchObject({ status: 'CONFIRMED', seatsTaken: 2 });
    expect((await outbox('booking.attendee-added'))[0]?.payload).toMatchObject({ attendeeId: ann });
  });

  it('declining an attendee gives the seat back', async () => {
    await book(at(10), 'Ann Lee', group.slug);
    await book(at(10), 'Bob Ray', group.slug);
    const waiting = await session();
    const bob = waiting.attendees[1]?.id ?? '';

    await owner.post(`/api/v1/bookings/${waiting.uid}/attendees/${bob}/decline`, {});

    const after = await session();
    expect(after.seatsTaken).toBe(1);
    expect(after.attendees.map((a) => a.status)).toEqual(['PENDING', 'DECLINED']);
  });

  it('the owner approves a group request only through its attendee', async () => {
    await book(at(10), 'Ann Lee', group.slug);
    const { uid } = await session();

    const res = await owner.post(`/api/v1/bookings/${uid}/approve`, {});

    expect(res.status).toBe(404);
  });
});
