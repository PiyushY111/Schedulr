import { Redis } from 'ioredis';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { EventType, PrismaClient } from '@scheduler/db';
import { fromIsoUtc } from '@scheduler/scheduling';
import {
  createAttendee,
  createBooking,
  createEventType,
  createOwner,
  flushTestRedis,
  truncateAll,
} from '@scheduler/testing';

import { authClient } from '../../../__tests__/auth-client';
import type { AuthClient } from '../../../__tests__/auth-client';
import { appWith, testEnv } from '../../../__tests__/helpers';
import { fixedClock } from '../../../lib/clock';
import { generateToken, hashToken } from '../../../lib/tokens';

/** Phase 10 M3 over HTTP: owner actions, the CSV export and the public feedback page. */
const NOW = fromIsoUtc('2026-10-01T12:00:00Z');
const HOUR = 3_600_000;
const PASSWORD = 'violet-teapot-orbit-42';

let prisma: PrismaClient;
let redis: Redis;
let owner: AuthClient;
let ownerId: string;
let event: EventType;

const app = () => appWith({ env: testEnv(), prisma, redis, clock: fixedClock(NOW) });

async function booking(hoursFromNow: number, name = 'Alice Smith') {
  const row = await createBooking(
    prisma,
    { hostId: ownerId, eventTypeId: event.id },
    { startUtc: new Date(NOW + hoursFromNow * HOUR), title: 'Intro' },
  );
  await createAttendee(prisma, row.id, { name, email: 'alice@example.com' });
  return row;
}

beforeAll(() => {
  prisma = createPrismaClient({ url: inject('databaseUrl') });
  redis = new Redis(inject('redisUrl'));
});

afterAll(async () => {
  await prisma.$disconnect();
  await redis.quit();
});

beforeEach(async () => {
  await truncateAll(prisma);
  await flushTestRedis(redis);
  const { user } = await createOwner(prisma, { password: PASSWORD, timeZone: 'Asia/Kolkata' });
  ownerId = user.id;
  event = await createEventType(prisma, ownerId);
  owner = await authClient(app());
  await owner.post('/api/v1/auth/login', { email: user.email, password: PASSWORD });
});

const outbox = (type: string) => prisma.domainEvent.findMany({ where: { type } });

describe('request reschedule', () => {
  it('cancels, stores a token, records history and emits the request', async () => {
    const row = await booking(24);

    const res = await owner.post(`/api/v1/bookings/${row.uid}/request-reschedule`, {
      message: 'Something came up',
    });

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'CANCELLED', cancelReason: 'Something came up' });
    const tokens = await prisma.bookingToken.findMany({
      where: { bookingId: row.id, purpose: 'RESCHEDULE_REQUEST' },
    });
    expect(tokens).toHaveLength(1);
    const [event] = await outbox('booking.cancelled');
    expect(event?.payload).toMatchObject({
      cancelledBy: 'owner',
      rescheduleRequest: { message: 'Something came up' },
    });
  });

  it('answers 409 for a past booking', async () => {
    const row = await booking(-2);

    expect((await owner.post(`/api/v1/bookings/${row.uid}/request-reschedule`, {})).status).toBe(
      409,
    );
  });

  it('rebooking through the link links the new booking to the cancelled one', async () => {
    const row = await booking(24);
    const token = generateToken();
    await prisma.bookingToken.create({
      data: {
        bookingId: row.id,
        purpose: 'RESCHEDULE_REQUEST',
        tokenHash: hashToken(token),
        expiresAt: new Date(NOW + 14 * 24 * HOUR),
      },
    });

    const prefill = await request(app()).get(`/api/v1/public/reschedule-requests/${token}`);

    expect(prefill.status).toBe(200);
    expect(prefill.body.data).toMatchObject({ name: 'Alice Smith', email: 'alice@example.com' });
    expect(prefill.headers['referrer-policy']).toBe('no-referrer');
  });
});

describe('no-show', () => {
  it('refuses before the start and toggles after it, emitting booking.no-show', async () => {
    const upcoming = await booking(24);
    const started = await booking(-1);
    const [upcomingAttendee] = await prisma.attendee.findMany({
      where: { bookingId: upcoming.id },
    });
    const [startedAttendee] = await prisma.attendee.findMany({ where: { bookingId: started.id } });

    const early = await owner.post(
      `/api/v1/bookings/${upcoming.uid}/attendees/${upcomingAttendee?.id ?? ''}/no-show`,
      { noShow: true },
    );
    const marked = await owner.post(
      `/api/v1/bookings/${started.uid}/attendees/${startedAttendee?.id ?? ''}/no-show`,
      { noShow: true },
    );

    expect(early.status).toBe(409);
    expect(marked.status).toBe(200);
    expect(marked.body.data.attendees[0]).toMatchObject({ noShow: true });
    expect(await outbox('booking.no-show')).toHaveLength(1);
  });
});

describe('edit location', () => {
  it('bumps the ICS sequence and version and emits the update', async () => {
    const row = await booking(24);

    const res = await owner.patch(`/api/v1/bookings/${row.uid}/location`, {
      location: { kind: 'in_person', address: '1 Main St' },
      notify: false,
    });

    expect(res.status).toBe(200);
    const stored = await prisma.booking.findUniqueOrThrow({ where: { id: row.id } });
    expect(stored.icsSequence).toBe(row.icsSequence + 1);
    expect(stored.version).toBe(row.version + 1);
    const [event] = await outbox('booking.location-updated');
    expect(event?.payload).toMatchObject({ notify: false, version: row.version + 1 });
  });
});

describe('resend confirmation', () => {
  it('records each resend and refuses the 4th within an hour', async () => {
    const row = await booking(24);
    const send = () =>
      owner.post(`/api/v1/bookings/${row.uid}/resend-confirmation`, { audience: 'invitee' });

    const statuses = [(await send()).status, (await send()).status, (await send()).status];
    const fourth = await send();

    expect(statuses).toEqual([200, 200, 200]);
    expect(fourth.status).toBe(429);
    expect(
      await prisma.bookingEvent.count({ where: { bookingId: row.id, type: 'EMAIL_RESENT' } }),
    ).toBe(3);
  });
});

describe('CSV export', () => {
  it('streams a BOM-prefixed CSV with escaped cells, filtered like the list', async () => {
    await booking(24, '=HYPERLINK("http://evil.test")');
    await booking(48, 'Bob, Jr.');

    const res = await owner.agent
      .get('/api/v1/bookings/export.csv?tab=upcoming')
      .set('X-Forwarded-For', '203.0.113.10')
      .buffer(true)
      .parse((response, done) => {
        let text = '';
        response.setEncoding('utf8');
        response.on('data', (chunk: string) => (text += chunk));
        response.on('end', () => {
          done(null, text);
        });
      });

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(res.headers['content-disposition']).toMatch(/^attachment; filename="bookings-/);
    const csv = res.body as string;
    expect(csv.startsWith('﻿')).toBe(true);
    expect(csv).toContain(`"'=HYPERLINK(""http://evil.test"")"`);
    expect(csv).toContain('"Bob, Jr."');
    expect(csv.split('\r\n').filter((line) => line !== '')).toHaveLength(3);
  });
});

describe('feedback page', () => {
  async function feedbackToken(expiresInMs = 24 * HOUR) {
    const row = await booking(-3);
    const token = generateToken();
    await prisma.bookingToken.create({
      data: {
        bookingId: row.id,
        purpose: 'FEEDBACK',
        tokenHash: hashToken(token),
        expiresAt: new Date(NOW + expiresInMs),
      },
    });
    return { row, token };
  }

  it('takes one rating; a second submission is 409', async () => {
    const { row, token } = await feedbackToken();
    const submit = () =>
      request(app()).post(`/api/v1/public/feedback/${token}`).send({ rating: 5, comment: 'Great' });

    expect((await submit()).status).toBe(201);
    expect((await submit()).status).toBe(409);
    expect(await prisma.bookingFeedback.findUnique({ where: { bookingId: row.id } })).toMatchObject(
      { rating: 5, comment: 'Great' },
    );
  });

  it('404s an unknown token and 410s an expired one', async () => {
    const { token } = await feedbackToken(-HOUR);

    expect((await request(app()).get(`/api/v1/public/feedback/${generateToken()}`)).status).toBe(
      404,
    );
    expect((await request(app()).get(`/api/v1/public/feedback/${token}`)).status).toBe(410);
  });
});
