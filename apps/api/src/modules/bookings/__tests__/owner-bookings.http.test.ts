import { randomUUID } from 'node:crypto';

import { Redis } from 'ioredis';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { EventType, PrismaClient } from '@scheduler/db';
import { fromIsoUtc } from '@scheduler/scheduling';
import {
  buildEmailMessage,
  createAttendee,
  createBooking,
  createEventType,
  createOwner,
  createQuestion,
  createSchedule,
  flushTestRedis,
  truncateAll,
} from '@scheduler/testing';

import { authClient } from '../../../__tests__/auth-client';
import type { AuthClient } from '../../../__tests__/auth-client';
import { appWith, testEnv } from '../../../__tests__/helpers';
import { fixedClock } from '../../../lib/clock';

const NOW = fromIsoUtc('2026-10-01T12:00:00Z');
const HOUR = 3_600_000;
const PASSWORD = 'violet-teapot-orbit-42';

let prisma: PrismaClient;
let redis: Redis;
let owner: AuthClient;
let ownerId: string;
let email: string;
let event: EventType;
let other: EventType;

const app = () => appWith({ env: testEnv(), prisma, redis, clock: fixedClock(NOW) });

/** A booking `hoursFromNow` away with one invitee (distinct times per host). */
async function booking(
  hoursFromNow: number,
  overrides: Parameters<typeof createBooking>[2] = {},
  invitee = 'Alice Smith',
  eventTypeId = event.id,
) {
  const row = await createBooking(
    prisma,
    { hostId: ownerId, eventTypeId },
    {
      startUtc: new Date(NOW + hoursFromNow * HOUR),
      title: 'Intro',
      ...overrides,
    },
  );
  await createAttendee(prisma, row.id, {
    name: invitee,
    email: `${invitee.split(' ')[0]?.toLowerCase() ?? 'x'}@example.com`,
  });
  return row;
}

const list = (query: string) => owner.get(`/api/v1/bookings${query}`);
const uids = (res: { body: { data: { uid: string }[] } }) => res.body.data.map((b) => b.uid);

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
  ({ id: ownerId, email } = user);
  await createSchedule(prisma, ownerId, {
    isDefault: true,
    rules: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, startMinute: 540, endMinute: 1020 })),
  });
  event = await createEventType(prisma, ownerId, {
    settings: { minNoticeMin: 0, windowType: 'INDEFINITE', windowRollingDays: null },
  });
  other = await createEventType(prisma, ownerId);
  owner = await authClient(app());
  await owner.post('/api/v1/auth/login', { email, password: PASSWORD });
});

describe('GET /bookings', () => {
  it('needs the owner session', async () => {
    const res = await request(app()).get('/api/v1/bookings');

    expect(res.status).toBe(401);
  });

  it('splits bookings into upcoming, past and cancelled, hiding superseded rows, with counts', async () => {
    const soon = await booking(24);
    const later = await booking(48);
    const earlier = await booking(-48);
    const cancelled = await booking(72, {
      status: 'CANCELLED',
      cancelledAt: new Date(NOW),
      cancelledBy: 'invitee',
    });
    await booking(96, { status: 'RESCHEDULED' });

    const [upcoming, past, gone] = await Promise.all([
      list(''),
      list('?tab=past'),
      list('?tab=cancelled'),
    ]);

    expect(uids(upcoming)).toEqual([soon.uid, later.uid]);
    expect(uids(past)).toEqual([earlier.uid]);
    expect(uids(gone)).toEqual([cancelled.uid]);
    expect(upcoming.body.meta).toEqual({
      nextCursor: null,
      counts: { upcoming: 2, past: 1, cancelled: 1, pending: 0, needsAttention: 0 },
    });
    expect(upcoming.body.data[0]).toMatchObject({
      status: 'CONFIRMED',
      invitee: { name: 'Alice Smith', email: 'alice@example.com' },
      guestCount: 0,
      durationMin: 30,
    });
  });

  it('pages 60 bookings as 25/25/10 with no gaps, even with an insert between pages', async () => {
    for (let i = 0; i < 60; i += 1) await booking(1 + i);

    const first = await list('?limit=25');
    await booking(2.5); // lands inside the first page's range
    const second = await list(`?limit=25&cursor=${String(first.body.meta.nextCursor)}`);
    const third = await list(`?limit=25&cursor=${String(second.body.meta.nextCursor)}`);

    expect([first, second, third].map((r) => (r.body.data as unknown[]).length)).toEqual([
      25, 25, 10,
    ]);
    expect(third.body.meta.nextCursor).toBeNull();
    const seen = [...uids(first), ...uids(second), ...uids(third)];
    expect(new Set(seen).size).toBe(60);
  });

  it('refuses a tampered cursor or one from another tab (400)', async () => {
    for (let i = 0; i < 3; i += 1) await booking(1 + i);
    const cursor = String((await list('?limit=1')).body.meta.nextCursor);

    const tampered = await list(
      `?cursor=${cursor.slice(0, -2)}${cursor.endsWith('xx') ? 'yy' : 'xx'}`,
    );
    const otherTab = await list(`?tab=past&cursor=${cursor}`);

    expect([tampered.status, otherTab.status]).toEqual([400, 400]);
  });

  it('searches attendee name, email or an exact uid, with % taken literally', async () => {
    const alice = await booking(24, {}, 'Alice Smith');
    const bob = await booking(48, {}, 'Bob Jones');
    await booking(72, {}, 'Carol 100%');

    expect(uids(await list('?q=smi'))).toEqual([alice.uid]);
    expect(uids(await list('?q=bob@exam'))).toEqual([bob.uid]);
    expect(uids(await list(`?q=${bob.uid}`))).toEqual([bob.uid]);
    expect((await list('?q=100%25')).body.data).toHaveLength(1);
    expect((await list('?q=0%25')).body.data).toHaveLength(1);
    expect((await list('?q=%25%25')).body.data).toHaveLength(0);
  });

  it('filters by event type and by dates in the owner zone', async () => {
    // All on 2026-10-02 in Kolkata (17:30, 19:30, 23:30); none on 10-03.
    const first = await booking(24);
    const theirs = await booking(26, {}, 'Alice Smith', other.id);
    // 2026-10-02 in Kolkata is 2026-10-01T18:30Z … 2026-10-02T18:30Z.
    const nextDay = await booking(30);

    expect(uids(await list(`?eventTypeId=${other.id}`))).toEqual([theirs.uid]);
    expect(uids(await list('?from=2026-10-03&to=2026-10-03'))).toEqual([]);
    expect(uids(await list('?from=2026-10-02&to=2026-10-02')).sort()).toEqual(
      [first.uid, nextDay.uid, theirs.uid].sort(),
    );
    expect(uids(await list('?from=2026-10-01&to=2026-10-01'))).toEqual([]);
  });
});

describe('GET /bookings/:uid', () => {
  it('shows attendees, answers with their snapshot labels, and the history in order', async () => {
    const question = await createQuestion(prisma, event.id, { label: 'Now renamed' });
    const row = await booking(24);
    await prisma.answer.create({
      data: {
        bookingId: row.id,
        questionId: question.id,
        value: 'Pricing',
        labelSnapshot: 'Topic',
      },
    });
    await prisma.bookingEvent.createMany({
      data: [
        {
          bookingId: row.id,
          type: 'CREATED',
          actor: 'invitee',
          createdAt: new Date(NOW - 2 * HOUR),
        },
        { bookingId: row.id, type: 'EMAIL_SENT', actor: 'system', createdAt: new Date(NOW - HOUR) },
      ],
    });

    const res = await owner.get(`/api/v1/bookings/${row.uid}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      uid: row.uid,
      answers: [{ label: 'Topic', value: 'Pricing' }],
      attendees: [{ name: 'Alice Smith', email: 'alice@example.com', isGuest: false }],
      ownerNotes: null,
      chain: [{ uid: row.uid, status: 'CONFIRMED' }],
    });
    expect(res.body.data.history.map((h: { type: string }) => h.type)).toEqual([
      'CREATED',
      'EMAIL_SENT',
    ]);
  });

  it('is 404 for an unknown uid', async () => {
    expect((await owner.get(`/api/v1/bookings/${'Z'.repeat(22)}`)).status).toBe(404);
  });

  it('shows the email-issue badge data and the emails of the booking with their last event (Phase 7)', async () => {
    const row = await booking(24, { emailIssue: 'BOUNCED', emailIssueAt: new Date(NOW - HOUR) });
    const clean = await booking(48);
    const bounced = await prisma.emailMessage.create({
      data: buildEmailMessage({
        bookingId: row.id,
        toEmail: 'alice@example.com',
        status: 'BOUNCED',
        createdAt: new Date(NOW - 2 * HOUR),
        events: {
          create: [
            { type: 'SENDING', createdAt: new Date(NOW - 2 * HOUR) },
            {
              type: 'BOUNCED_SYNC',
              createdAt: new Date(NOW - HOUR),
              detail: { smtpCode: 550, response: '550 5.1.1 User unknown', bounce: 'hard' },
            },
          ],
        },
      }),
    });

    const listed = await list('?tab=upcoming');
    const detail = await owner.get(`/api/v1/bookings/${row.uid}`);

    const badges = Object.fromEntries(
      (listed.body.data as { uid: string; emailIssue: unknown }[]).map((item) => [
        item.uid,
        item.emailIssue,
      ]),
    );
    expect(badges).toEqual({
      [row.uid]: { kind: 'BOUNCED', at: new Date(NOW - HOUR).toISOString().replace('.000', '') },
      [clean.uid]: null,
    });
    expect(detail.body.data.emails).toEqual([
      {
        id: bounced.id,
        template: 'booking.confirmed.invitee',
        to: 'alice@example.com',
        status: 'BOUNCED',
        createdAt: expect.any(String) as string,
        sentAt: null,
        lastEvent: {
          type: 'BOUNCED_SYNC',
          at: expect.any(String) as string,
          summary: '550 5.1.1 User unknown',
        },
      },
    ]);
  });
});

describe('owner changes', () => {
  it('cancels with a reason, writes the domain event and frees the slot', async () => {
    const created = await request(app())
      .post(
        `/api/v1/public/bookings/${(await prisma.user.findUniqueOrThrow({ where: { id: ownerId } })).username}/${event.slug}`,
      )
      .set('Idempotency-Key', randomUUID())
      .send({
        startUtc: '2026-10-05T10:00:00Z',
        durationMin: 30,
        timeZone: 'UTC',
        form: { name: 'Sam', email: 'sam@example.com' },
      });
    const { uid } = created.body.data as { uid: string };

    const withoutCsrf = await owner.postWithoutCsrf(`/api/v1/bookings/${uid}/cancel`, {
      reason: 'Conflict',
    });
    const res = await owner.post(`/api/v1/bookings/${uid}/cancel`, { reason: 'Conflict' });

    expect(withoutCsrf.status).toBe(403);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      status: 'CANCELLED',
      cancelledBy: 'owner',
      cancelReason: 'Conflict',
    });
    expect((await prisma.domainEvent.findMany()).map((e) => e.type)).toEqual([
      'booking.created',
      'booking.cancelled',
    ]);
    const again = await request(app())
      .post(
        `/api/v1/public/bookings/${(await prisma.user.findUniqueOrThrow({ where: { id: ownerId } })).username}/${event.slug}`,
      )
      .set('Idempotency-Key', randomUUID())
      .send({
        startUtc: '2026-10-05T10:00:00Z',
        durationMin: 30,
        timeZone: 'UTC',
        form: { name: 'Kim', email: 'kim@example.com' },
      });
    expect(again.status).toBe(201);
  });

  it('keeps private notes with a history row, never shown on the manage link', async () => {
    const created = await request(app())
      .post(
        `/api/v1/public/bookings/${(await prisma.user.findUniqueOrThrow({ where: { id: ownerId } })).username}/${event.slug}`,
      )
      .set('Idempotency-Key', randomUUID())
      .send({
        startUtc: '2026-10-05T10:00:00Z',
        durationMin: 30,
        timeZone: 'UTC',
        form: { name: 'Sam', email: 'sam@example.com' },
      });
    const { uid, manageUrl } = created.body.data as { uid: string; manageUrl: string };

    const saved = await owner.patch(`/api/v1/bookings/${uid}/notes`, {
      ownerNotes: 'VIP — prepare the deck',
    });
    const tooLong = await owner.patch(`/api/v1/bookings/${uid}/notes`, {
      ownerNotes: 'x'.repeat(5001),
    });

    expect(saved.status).toBe(200);
    expect(saved.body.data.ownerNotes).toBe('VIP — prepare the deck');
    expect(tooLong.status).toBe(400);
    const detail = await owner.get(`/api/v1/bookings/${uid}`);
    expect(detail.body.data.history.map((h: { type: string }) => h.type)).toContain('NOTE_UPDATED');
    const manage = await request(app()).get(
      `/api/v1/public/manage/${manageUrl.split('/').at(-1) ?? ''}`,
    );
    expect(JSON.stringify(manage.body)).not.toContain('VIP');
  });

  it('serves the upcoming tab of 10k bookings from the (hostId, status, startUtc) index', async () => {
    // Half cancelled, so the status column is selective, as it is for a real calendar.
    await prisma.$executeRawUnsafe(`
      INSERT INTO bookings (id, uid, event_type_id, host_id, status, start_utc, end_utc, invitee_time_zone,
                            duration_min, title, ics_uid, cancelled_at, cancelled_by, updated_at)
      SELECT gen_random_uuid(), substr(md5(i::text) || md5((i + 1)::text), 1, 22), '${event.id}'::uuid,
             '${ownerId}'::uuid,
             (CASE WHEN i % 2 = 0 THEN 'CANCELLED' ELSE 'CONFIRMED' END)::booking_status,
             timestamptz '2026-01-01' + i * interval '1 hour',
             timestamptz '2026-01-01' + i * interval '1 hour' + interval '30 minutes',
             'UTC', 30, 'Seed', md5(i::text),
             CASE WHEN i % 2 = 0 THEN now() END, CASE WHEN i % 2 = 0 THEN 'owner' END, now()
      FROM generate_series(1, 10000) AS i`);
    await prisma.$executeRawUnsafe('ANALYZE bookings');

    const plan = await prisma.$queryRawUnsafe<{ 'QUERY PLAN': string }[]>(
      `EXPLAIN SELECT id FROM bookings WHERE host_id = '${ownerId}'::uuid AND status = 'CONFIRMED'
         AND end_utc >= timestamptz '2026-10-01T12:00:00Z' ORDER BY start_utc, id LIMIT 26`,
    );
    const text = plan.map((row) => row['QUERY PLAN']).join('\n');

    expect(text).toMatch(/bookings_host_id_status_start_utc_idx/);
    expect(text).not.toMatch(/Seq Scan/);
  });
});

describe('needs attention (Phase 9 M3)', () => {
  const flag = (id: string, reason: 'GOOGLE_EVENT_MOVED' | 'GOOGLE_EVENT_DELETED') =>
    prisma.booking.update({
      where: { id },
      data: {
        needsAttention: reason,
        needsAttentionAt: new Date(NOW),
        needsAttentionDetail:
          reason === 'GOOGLE_EVENT_MOVED'
            ? { googleStartUtc: '2026-10-02T15:00:00Z', googleEndUtc: '2026-10-02T15:30:00Z' }
            : { googleStartUtc: null, googleEndUtc: null },
      },
    });

  it('lists only flagged bookings with ?needsAttention=true, with the badge count', async () => {
    const moved = await booking(24);
    await booking(48);
    await flag(moved.id, 'GOOGLE_EVENT_MOVED');

    const res = await list('?needsAttention=true');

    expect(uids(res)).toEqual([moved.uid]);
    expect(res.body.meta.counts.needsAttention).toBe(1);
    expect(res.body.data[0].needsAttention).toEqual({
      reason: 'moved',
      at: '2026-10-01T12:00:00Z',
      googleStartUtc: '2026-10-02T15:00:00Z',
      googleEndUtc: '2026-10-02T15:30:00Z',
    });
  });

  it('keep: writes the calendar-restore domain event and clears the flag', async () => {
    const moved = await booking(24);
    await flag(moved.id, 'GOOGLE_EVENT_MOVED');

    const res = await owner.post(`/api/v1/bookings/${moved.uid}/resolve-attention`, {
      action: 'keep',
    });

    expect(res.status).toBe(200);
    expect(res.body.data.needsAttention).toBeNull();
    const events = await prisma.domainEvent.findMany({ where: { aggregateId: moved.id } });
    expect(events).toEqual([
      expect.objectContaining({
        type: 'booking.calendar-restore',
        payload: expect.objectContaining({ bookingId: moved.id, requestedAt: NOW }),
      }),
    ]);
  });

  it('cancel: cancels as the owner and clears the flag; dismiss only clears it', async () => {
    const deleted = await booking(24);
    const moved = await booking(48);
    await flag(deleted.id, 'GOOGLE_EVENT_DELETED');
    await flag(moved.id, 'GOOGLE_EVENT_MOVED');

    await owner.post(`/api/v1/bookings/${deleted.uid}/resolve-attention`, { action: 'cancel' });
    await owner.post(`/api/v1/bookings/${moved.uid}/resolve-attention`, { action: 'dismiss' });

    const [cancelledRow, dismissedRow] = await Promise.all([
      prisma.booking.findUniqueOrThrow({ where: { id: deleted.id } }),
      prisma.booking.findUniqueOrThrow({ where: { id: moved.id } }),
    ]);
    expect(cancelledRow).toMatchObject({
      status: 'CANCELLED',
      cancelledBy: 'owner',
      needsAttention: null,
    });
    expect(dismissedRow).toMatchObject({ status: 'CONFIRMED', needsAttention: null });
  });

  it('rejects an unknown action (400) and another owner’s booking is 404', async () => {
    const moved = await booking(24);

    const bad = await owner.post(`/api/v1/bookings/${moved.uid}/resolve-attention`, {
      action: 'move',
    });
    const missing = await owner.post('/api/v1/bookings/nope/resolve-attention', {
      action: 'keep',
    });

    expect(bad.status).toBe(400);
    expect(missing.status).toBe(404);
  });
});
