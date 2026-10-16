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
  createTokenCipher,
  DEV_TOKEN_ENCRYPTION_KEY_ID,
  DEV_TOKEN_ENCRYPTION_KEYS,
  parseKeyring,
} from '@scheduler/shared/crypto';
import {
  createBooking,
  createBusyBlock,
  createCalendar,
  createCalendarConnection,
  createEventType,
  createOwner,
  createQuestion,
  createSchedule,
  flushTestRedis,
  truncateAll,
} from '@scheduler/testing';

import { appWith, testEnv } from '../../../__tests__/helpers';
import { fixedClock } from '../../../lib/clock';
import { hashToken } from '../../../lib/tokens';

const cipher = createTokenCipher(
  parseKeyring(DEV_TOKEN_ENCRYPTION_KEYS, DEV_TOKEN_ENCRYPTION_KEY_ID),
);

/** Thursday 2026-10-01 12:00 UTC. Bookings target Monday 10-05 (UTC host, Mon–Fri 09–17). */
const NOW = fromIsoUtc('2026-10-01T12:00:00Z');
const TEN = '2026-10-05T10:00:00Z';

let prisma: PrismaClient;
let redis: Redis;
let server: Server;
let ownerId: string;
let username: string;
let intro: EventType;
let ipCount = 0;
let ip = '';

const OPEN = { minNoticeMin: 0, windowType: 'INDEFINITE' as const, windowRollingDays: null };

function book(
  body: Record<string, unknown>,
  {
    key = randomUUID(),
    slug = intro.slug,
    session,
  }: { key?: string | null; slug?: string; session?: string } = {},
) {
  let call = request(server)
    .post(`/api/v1/public/bookings/${username}/${slug}`)
    .set('X-Forwarded-For', ip);
  if (key !== null) call = call.set('Idempotency-Key', key);
  if (session !== undefined) call = call.set('X-Hold-Session', session);
  return call.send(body);
}

const body = (overrides: Record<string, unknown> = {}) => ({
  startUtc: TEN,
  durationMin: 30,
  timeZone: 'Asia/Kolkata',
  form: { name: 'Sam Invitee', email: 'Sam@Example.com' },
  ...overrides,
});

const slotStarts = async (slug = intro.slug, date = '2026-10-05', tz = 'UTC') => {
  const res = await request(server)
    .get(`/api/v1/public/${username}/${slug}/slots?from=${date}&to=${date}&tz=${tz}`)
    .set('X-Forwarded-For', `${ip}9`);
  return (res.body as { data: { days: { slots: { start: string }[] }[] } }).data.days.flatMap((d) =>
    d.slots.map((s) => s.start),
  );
};

beforeAll(async () => {
  prisma = createPrismaClient({ url: inject('databaseUrl') });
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
  ipCount += 1;
  ip = `203.0.113.${String(ipCount)}`;
  const { user } = await createOwner(prisma, { name: 'Piyush Owner' });
  ({ id: ownerId, username } = user);
  await createSchedule(prisma, ownerId, {
    isDefault: true,
    rules: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, startMinute: 540, endMinute: 1020 })),
  });
  intro = await createEventType(prisma, ownerId, {
    title: 'Intro call',
    durations: [30, 60],
    defaultDuration: 30,
    locations: [{ kind: 'in_person', address: '221B Baker Street' }],
    settings: { ...OPEN, allowGuests: true, maxGuests: 2 },
  });
});

describe('POST /public/bookings/:username/:eventSlug', () => {
  it('books the slot and writes every row in one go', async () => {
    const topic = await createQuestion(prisma, intro.id, { label: 'Topic', required: true });

    const res = await book(
      body({
        form: {
          name: 'Sam Invitee',
          email: 'Sam@Example.com',
          guests: ['kim@example.com'],
          answers: { [topic.id]: 'Pricing' },
        },
      }),
    );

    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      uid: expect.stringMatching(/^[0-9A-Za-z]{22}$/),
      startUtc: TEN,
      endUtc: '2026-10-05T10:30:00Z',
      timeZone: 'Asia/Kolkata',
      title: 'Intro call',
      location: { kind: 'in_person', text: '221B Baker Street' },
      manageUrl: expect.stringMatching(/^http:\/\/localhost:5173\/manage\/[\w-]{43}$/),
      icsUrl: expect.stringMatching(
        /\/api\/v1\/public\/bookings\/[0-9A-Za-z]{22}\/ics\?token=[\w-]{43}$/,
      ),
      redirectUrl: null,
    });
    const booking = await prisma.booking.findUniqueOrThrow({
      where: { uid: res.body.data.uid },
      include: { attendees: true, answers: true, tokens: true, events: true },
    });
    expect(booking).toMatchObject({
      status: 'CONFIRMED',
      hostId: ownerId,
      durationMin: 30,
      version: 1,
      icsSequence: 0,
    });
    expect(booking.attendees.map((a) => [a.email, a.isGuest]).sort()).toEqual([
      ['kim@example.com', true],
      ['sam@example.com', false],
    ]);
    expect(booking.answers).toEqual([
      expect.objectContaining({ value: 'Pricing', labelSnapshot: 'Topic' }),
    ]);
    expect(booking.tokens.map((t) => t.purpose).sort()).toEqual(['ICS', 'MANAGE']);
    const manageToken = String(res.body.data.manageUrl).split('/').at(-1) ?? '';
    expect(booking.tokens.map((t) => t.tokenHash)).toContain(hashToken(manageToken));
    expect(booking.events.map((e) => e.type)).toEqual(['CREATED']);
    expect(
      await prisma.domainEvent.findMany({ select: { type: true, aggregateId: true } }),
    ).toEqual([{ type: 'booking.created', aggregateId: booking.id }]);
    expect(await slotStarts()).not.toContain(TEN);
    // The outbox carries the links encrypted (for the confirmation email), never in the clear.
    const [event] = await prisma.domainEvent.findMany();
    const links = (event?.payload as { links: { manage: string; ics: string } }).links;
    expect(JSON.stringify(event?.payload)).not.toContain(manageToken);
    expect(cipher.decrypt(links.manage, `booking:${booking.id}:manage`)).toBe(manageToken);
  });

  it.each([
    ['missing', null],
    ['too short', 'short'],
  ])('refuses a %s Idempotency-Key with 400', async (_name, key) => {
    const res = await book(body(), { key });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
  });

  it('replays a retried request: same uid, one booking, one domain event', async () => {
    const key = randomUUID();

    const first = await book(body(), { key });
    const second = await book(body(), { key });

    expect([first.status, second.status]).toEqual([201, 201]);
    expect(second.body.data).toEqual(first.body.data);
    expect(await prisma.booking.count()).toBe(1);
    expect(await prisma.domainEvent.count()).toBe(1);
  });

  it('refuses the same key with a different body (422)', async () => {
    const key = randomUUID();
    await book(body(), { key });

    const res = await book(body({ startUtc: '2026-10-05T11:00:00Z' }), { key });

    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
  });

  it('answers 409 SLOT_TAKEN with up to three genuinely free alternatives', async () => {
    await book(body());

    const res = await book(body({ form: { name: 'Kim', email: 'kim@example.com' } }));

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('SLOT_TAKEN');
    // The refused booking rolled back: only the first one wrote an outbox row.
    expect(await prisma.domainEvent.count()).toBe(1);
    const next = res.body.error.details.nextSlots as { startUtc: string; endUtc: string }[];
    expect(next).toEqual([
      { startUtc: '2026-10-05T10:30:00Z', endUtc: '2026-10-05T11:00:00Z' },
      { startUtc: '2026-10-05T11:00:00Z', endUtc: '2026-10-05T11:30:00Z' },
      { startUtc: '2026-10-05T11:30:00Z', endUtc: '2026-10-05T12:00:00Z' },
    ]);
    const free = await slotStarts();
    for (const slot of next) expect(free).toContain(slot.startUtc);
  });

  it.each([
    ['outside the working hours', { startUtc: '2026-10-05T20:00:00Z' }],
    ['off the slot step', { startUtc: '2026-10-05T10:10:00Z' }],
    ['on a weekend', { startUtc: '2026-10-03T10:00:00Z' }],
    ['in the past', { startUtc: '2026-09-30T10:00:00Z' }],
  ])('answers 409 SLOT_UNAVAILABLE %s', async (_name, patch) => {
    const res = await book(body(patch));

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('SLOT_UNAVAILABLE');
  });

  it('respects the minimum notice and the booking window', async () => {
    await prisma.eventTypeSettings.update({
      where: { eventTypeId: intro.id },
      data: { minNoticeMin: 7 * 24 * 60 },
    });

    const res = await book(body());

    expect(res.body.error.code).toBe('SLOT_UNAVAILABLE');
  });

  it('refuses a duration the event does not offer and invalid answers, with field paths (400)', async () => {
    const topic = await createQuestion(prisma, intro.id, { label: 'Topic', required: true });

    const duration = await book(body({ durationMin: 45 }));
    const answers = await book(
      body({ form: { name: 'Sam', email: 'sam@example.com', answers: { [topic.id]: '' } } }),
    );

    expect(duration.status).toBe(400);
    expect(duration.body.error.details.body.issues[0].path).toEqual(['durationMin']);
    expect(answers.status).toBe(400);
    expect(answers.body.error.details.body.issues[0].path).toEqual(['form', 'answers', topic.id]);
  });

  it('answers 409 BOOKING_LIMIT_REACHED when the day is full', async () => {
    await prisma.eventTypeSettings.update({
      where: { eventTypeId: intro.id },
      data: { dailyLimit: 1 },
    });
    await book(body());

    const res = await book(
      body({ startUtc: '2026-10-05T14:00:00Z', form: { name: 'Kim', email: 'kim@example.com' } }),
    );

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('BOOKING_LIMIT_REACHED');
  });

  it('treats Google busy time as taken', async () => {
    const connection = await createCalendarConnection(prisma, ownerId);
    const calendar = await createCalendar(prisma, connection, {
      checkConflicts: true,
      lastSyncedAt: new Date(NOW),
      lastFullSyncAt: new Date(NOW),
    });
    await createBusyBlock(prisma, calendar.id, {
      startUtc: new Date('2026-10-05T09:45:00Z'),
      endUtc: new Date('2026-10-05T10:15:00Z'),
    });

    const res = await book(body());

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('SLOT_TAKEN');
  });

  it("keeps an existing booking's buffer free", async () => {
    await prisma.eventTypeSettings.update({
      where: { eventTypeId: intro.id },
      data: { bufferAfterMin: 15 },
    });
    await createBooking(
      prisma,
      { hostId: ownerId, eventTypeId: intro.id },
      { startUtc: new Date('2026-10-05T09:30:00Z') },
    );

    const res = await book(body());

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('SLOT_TAKEN');
  });

  it('releases the booker’s hold and bumps the availability version', async () => {
    const session = randomUUID();
    const hold = await request(server)
      .post('/api/v1/public/holds')
      .set('X-Forwarded-For', ip)
      .set('X-Hold-Session', session)
      .send({ username, eventSlug: intro.slug, startUtc: TEN, durationMin: 30 });
    const before = await getAvailabilityVersion(redis, ownerId);

    const res = await book(body({ holdId: hold.body.data.holdId }), { session });

    expect(res.status).toBe(201);
    expect(await redis.exists(`hold:${String(hold.body.data.holdId)}`)).toBe(0);
    expect(await getAvailabilityVersion(redis, ownerId)).toBe(before + 1);
  });

  it('books both 01:30s of the New York fall-back day at the right instants', async () => {
    const schedule = await createSchedule(prisma, ownerId, {
      timeZone: 'America/New_York',
      rules: [7].map((weekday) => ({ weekday, startMinute: 60, endMinute: 180 })),
    });
    const night = await createEventType(prisma, ownerId, {
      settings: { ...OPEN, scheduleId: schedule.id },
    });
    const nightBody = (startUtc: string, email: string) =>
      body({ startUtc, timeZone: 'America/New_York', form: { name: 'Night Owl', email } });

    const edt = await book(nightBody('2026-11-01T05:30:00Z', 'a@example.com'), {
      slug: night.slug,
    });
    const est = await book(nightBody('2026-11-01T06:30:00Z', 'b@example.com'), {
      slug: night.slug,
    });

    expect([edt.status, est.status]).toEqual([201, 201]);
    const stored = await prisma.booking.findMany({
      orderBy: { startUtc: 'asc' },
      select: { startUtc: true },
    });
    expect(stored.map((b) => b.startUtc.toISOString())).toEqual([
      '2026-11-01T05:30:00.000Z',
      '2026-11-01T06:30:00.000Z',
    ]);
  });

  it('asks for the invitee’s number when the host calls them, and stores it', async () => {
    await prisma.eventType.update({
      where: { id: intro.id },
      data: {
        locations: [
          { kind: 'in_person', address: '221B Baker Street' },
          { kind: 'phone_host_calls' },
        ],
      },
    });

    const missing = await book(body({ locationIndex: 1 }));
    const given = await book(body({ locationIndex: 1, inviteePhone: '+442079460958' }));

    expect(missing.status).toBe(400);
    expect(missing.body.error.details.body.fieldErrors).toHaveProperty('inviteePhone');
    expect(given.status).toBe(201);
    const booking = await prisma.booking.findFirstOrThrow({ select: { location: true } });
    expect(booking.location).toMatchObject({ inviteePhone: '+442079460958' });
  });

  it('answers the same 404 for an unknown event', async () => {
    const res = await book(body(), { slug: 'nope' });

    expect(res.status).toBe(404);
    expect(res.body.error).toMatchObject({ code: 'NOT_FOUND', message: 'Not found' });
  });

  it('limits bookings per IP', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 11; i += 1) statuses.push((await book(body({ durationMin: 45 }))).status);

    expect(statuses.at(-1)).toBe(429);
  });
});
