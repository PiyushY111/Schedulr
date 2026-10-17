import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';

import { Redis } from 'ioredis';
import { pino } from 'pino';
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

import { appWith, testEnv } from '../../../__tests__/helpers';
import { fixedClock } from '../../../lib/clock';
import { hashToken } from '../../../lib/tokens';

/** Thursday 2026-10-01 12:00 UTC; bookings on Monday 10-05 (UTC host, Mon–Fri 09–17). */
const NOW = fromIsoUtc('2026-10-01T12:00:00Z');
const at = (hour: number, minute = 0) =>
  `2026-10-05T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00Z`;

let prisma: PrismaClient;
let redis: Redis;
let server: Server;
let username: string;
let ownerId: string;
let event: EventType;
let ip = 0;
const logLines: string[] = [];

const nextIp = () => `198.18.0.${String((ip += 1) % 250)}`;

async function book(startUtc = at(10), email = 'alice@example.com') {
  const res = await request(server)
    .post(`/api/v1/public/bookings/${username}/${event.slug}`)
    .set('X-Forwarded-For', nextIp())
    .set('Idempotency-Key', randomUUID())
    .send({ startUtc, durationMin: 30, timeZone: 'Asia/Kolkata', form: { name: 'Alice', email } });
  return res;
}

const tokenOf = (manageUrl: string) => manageUrl.split('/').at(-1) ?? '';
const manage = (token: string) =>
  request(server).get(`/api/v1/public/manage/${token}`).set('X-Forwarded-For', nextIp());
const reschedule = (
  token: string,
  startUtc: string,
  key: string = randomUUID(),
  durationMin?: number,
) =>
  request(server)
    .post(`/api/v1/public/manage/${token}/reschedule`)
    .set('X-Forwarded-For', nextIp())
    .set('Idempotency-Key', key)
    .send({
      startUtc,
      timeZone: 'Europe/London',
      ...(durationMin === undefined ? {} : { durationMin }),
    });
const cancel = (token: string, reason?: string) =>
  request(server)
    .post(`/api/v1/public/manage/${token}/cancel`)
    .set('X-Forwarded-For', nextIp())
    .send(reason === undefined ? {} : { reason });

const activeInChain = async (icsUid: string) =>
  prisma.booking.count({ where: { icsUid, status: { in: ['PENDING', 'CONFIRMED'] } } });

beforeAll(async () => {
  prisma = createPrismaClient({ url: inject('databaseUrl') });
  redis = new Redis(inject('redisUrl'));
  const logger = pino({ level: 'info' }, { write: (line: string) => logLines.push(line) });
  server = appWith({ env: testEnv(), prisma, redis, logger, clock: fixedClock(NOW) }).listen(
    0,
    '127.0.0.1',
  );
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
  const { user } = await createOwner(prisma, { name: 'Piyush' });
  username = user.username;
  ownerId = user.id;
  await createSchedule(prisma, user.id, {
    isDefault: true,
    rules: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, startMinute: 540, endMinute: 1020 })),
  });
  event = await createEventType(prisma, user.id, {
    title: 'Intro',
    durations: [30, 60],
    defaultDuration: 30,
    locations: [{ kind: 'in_person', address: '221B Baker Street' }],
    settings: {
      minNoticeMin: 0,
      windowType: 'INDEFINITE',
      windowRollingDays: null,
      maxReschedules: 2,
    },
  });
});

describe('GET /public/manage/:token', () => {
  it('shows the invitee’s booking with what they may do, and never the raw token in the database', async () => {
    const { manageUrl, uid } = (await book()).body.data as { manageUrl: string; uid: string };
    const token = tokenOf(manageUrl);

    const res = await manage(token);

    expect(res.status).toBe(200);
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    expect(res.body.data).toMatchObject({
      uid,
      status: 'CONFIRMED',
      title: 'Intro',
      startUtc: at(10),
      endUtc: at(10, 30),
      timeZone: 'Asia/Kolkata',
      durationMin: 30,
      durations: [30, 60],
      hostName: 'Piyush',
      username,
      eventSlug: event.slug,
      location: { text: '221B Baker Street' },
      canReschedule: true,
      canCancel: true,
    });
    expect(res.body.data).not.toHaveProperty('ownerNotes');
    const stored = await prisma.bookingToken.findMany({ select: { tokenHash: true } });
    expect(stored.map((t) => t.tokenHash)).toContain(hashToken(token));
    expect(JSON.stringify(stored)).not.toContain(token);
  });

  it('answers the same 404 for a tampered, expired or revoked token', async () => {
    const token = tokenOf((await book()).body.data.manageUrl as string);
    const tampered = await manage(`${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}`);
    await prisma.bookingToken.updateMany({
      where: { purpose: 'MANAGE' },
      data: { expiresAt: new Date(NOW - 1) },
    });
    const expired = await manage(token);
    await prisma.bookingToken.updateMany({
      where: { purpose: 'MANAGE' },
      data: { expiresAt: new Date(NOW + 1e10), revokedAt: new Date(NOW) },
    });
    const revoked = await manage(token);

    for (const res of [tampered, expired, revoked]) {
      expect(res.status).toBe(404);
      expect(res.body.error).toMatchObject({ code: 'NOT_FOUND', message: 'Not found' });
    }
  });
});

describe('POST /public/manage/:token/reschedule', () => {
  it('moves the meeting: old row RESCHEDULED, new row CONFIRMED on the same UID, new link works, old link is gone', async () => {
    const created = (await book()).body.data as { manageUrl: string; uid: string };
    const oldToken = tokenOf(created.manageUrl);

    const res = await reschedule(oldToken, at(14));

    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      startUtc: at(14),
      endUtc: at(14, 30),
      timeZone: 'Europe/London',
    });
    const [old, fresh] = await prisma.booking.findMany({ orderBy: { createdAt: 'asc' } });
    expect(old).toMatchObject({ status: 'RESCHEDULED', icsSequence: 0, version: 1 });
    expect(fresh).toMatchObject({
      status: 'CONFIRMED',
      icsUid: old?.icsUid,
      icsSequence: 1,
      version: 2,
      rescheduleCount: 1,
      rescheduledFromId: old?.id,
    });
    expect(await prisma.attendee.count({ where: { bookingId: fresh?.id ?? '' } })).toBe(1);
    expect((await manage(tokenOf(res.body.data.manageUrl as string))).status).toBe(200);
    expect((await manage(oldToken)).status).toBe(404);
    expect(
      (await prisma.domainEvent.findMany({ orderBy: { createdAt: 'asc' } })).map((e) => e.type),
    ).toEqual(['booking.created', 'booking.rescheduled']);
  });

  it('allows moving onto a time that overlaps the meeting itself (10:00–10:30 → 10:00–11:00)', async () => {
    const token = tokenOf((await book(at(10))).body.data.manageUrl as string);

    const res = await reschedule(token, at(10), randomUUID(), 60);

    expect(res.status).toBe(201);
    expect(res.body.data.endUtc).toBe(at(11));
  });

  it('keeps the original in place when the new time is taken (409 SLOT_TAKEN)', async () => {
    const token = tokenOf((await book(at(10))).body.data.manageUrl as string);
    await book(at(14), 'kim@example.com');

    const res = await reschedule(token, at(14));

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('SLOT_TAKEN');
    expect(
      await prisma.booking.findFirstOrThrow({ where: { startUtc: new Date(at(10)) } }),
    ).toMatchObject({ status: 'CONFIRMED' });
  });

  it('race: 10 concurrent reschedules to 10 free slots → exactly one wins, one active row', async () => {
    const created = (await book(at(9))).body.data as { manageUrl: string; uid: string };
    const token = tokenOf(created.manageUrl);
    const targets = [10, 11, 12, 13, 14, 15, 16].flatMap((h) => [at(h), at(h, 30)]).slice(0, 10);

    const responses = await Promise.all(targets.map((start) => reschedule(token, start)));

    expect(responses.filter((r) => r.status === 201)).toHaveLength(1);
    expect(
      responses.filter((r) => r.status !== 201).every((r) => [404, 409].includes(r.status)),
    ).toBe(true);
    expect(await activeInChain(created.uid)).toBe(1);
  });

  it('race: a reschedule and a new booking for the same slot → exactly one wins, nothing lost', async () => {
    const created = (await book(at(9))).body.data as { manageUrl: string; uid: string };

    const [moved, booked] = await Promise.all([
      reschedule(tokenOf(created.manageUrl), at(15)),
      book(at(15), 'kim@example.com'),
    ]);

    expect([moved.status, booked.status].sort()).toEqual([201, 409]);
    expect(await activeInChain(created.uid)).toBe(1);
    expect(
      await prisma.booking.count({ where: { status: 'CONFIRMED', startUtc: new Date(at(15)) } }),
    ).toBe(1);
    if (moved.status === 409) {
      expect(
        await prisma.booking.findFirstOrThrow({
          where: { icsUid: created.uid, status: 'CONFIRMED' },
        }),
      ).toMatchObject({ startUtc: new Date(at(9)) });
    }
  });

  it.each([
    ['notice', { rescheduleMinNoticeMin: 7 * 24 * 60 }, 'notice'],
    ['max_reschedules', { maxReschedules: 0 }, 'max_reschedules'],
  ])('refuses a reschedule against the %s policy', async (_name, settings, rule) => {
    const token = tokenOf((await book()).body.data.manageUrl as string);
    await prisma.eventTypeSettings.update({ where: { eventTypeId: event.id }, data: settings });

    const res = await reschedule(token, at(14));

    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({ code: 'POLICY_VIOLATION', details: { rule } });
    expect((await manage(token)).body.data).toMatchObject({ canReschedule: false });
  });

  it('refuses once the meeting has started', async () => {
    const token = tokenOf((await book()).body.data.manageUrl as string);
    await prisma.booking.updateMany({
      data: { startUtc: new Date(NOW - 60_000), endUtc: new Date(NOW + 29 * 60_000) },
    });

    const res = await reschedule(token, at(14));

    expect(res.body.error).toMatchObject({
      code: 'POLICY_VIOLATION',
      details: { rule: 'started' },
    });
  });

  it('replays a retried reschedule with the same key', async () => {
    const token = tokenOf((await book()).body.data.manageUrl as string);
    const key = randomUUID();

    const first = await reschedule(token, at(14), key);
    const second = await reschedule(token, at(14), key);

    expect([first.status, second.status]).toEqual([201, 201]);
    expect(second.body.data.uid).toBe(first.body.data.uid);
    expect(await prisma.booking.count()).toBe(2);
  });

  it('refuses a key reused with a different body (422), and keeps the first result', async () => {
    const token = tokenOf((await book()).body.data.manageUrl as string);
    const key = randomUUID();
    const first = await reschedule(token, at(14), key);
    const newToken = tokenOf(first.body.data.manageUrl as string);

    const reused = await reschedule(newToken, at(15), key);

    expect(reused.status).toBe(422);
    expect(await prisma.booking.count({ where: { status: 'CONFIRMED' } })).toBe(1);
  });

  it('refuses a duration the event does not offer (400) and a malformed key', async () => {
    const token = tokenOf((await book()).body.data.manageUrl as string);

    const duration = await reschedule(token, at(14), randomUUID(), 45);
    const badKey = await reschedule(token, at(14), 'not-a-key');

    expect([duration.status, badKey.status]).toEqual([400, 400]);
    expect(duration.body.error.code).toBe('VALIDATION_FAILED');
    expect(await prisma.booking.count({ where: { status: 'CONFIRMED' } })).toBe(1);
  });

  it('refuses a time a poll or snippet holds (409 SLOT_HELD) with alternatives', async () => {
    const token = tokenOf((await book()).body.data.manageUrl as string);
    await prisma.slotHold.create({
      data: {
        ownerId,
        source: 'POLL',
        sourceId: randomUUID(),
        optionRef: 'option-1',
        startUtc: new Date(at(14)),
        endUtc: new Date(at(14, 30)),
        expiresAt: new Date(NOW + 24 * 3_600_000),
        createdAt: new Date(NOW),
      },
    });

    const res = await reschedule(token, at(14));

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('SLOT_HELD');
    expect(res.body.error.details.nextSlots.length).toBeGreaterThan(0);
    expect((await manage(token)).status).toBe(200);
  });
});

describe('POST /public/manage/:token/cancel', () => {
  it('cancels (idempotently), keeps the .ics readable, and frees the slot', async () => {
    const created = (await book()).body.data as { manageUrl: string; icsUrl: string };
    const token = tokenOf(created.manageUrl);

    const first = await cancel(token, 'Something came up');
    const again = await cancel(token);

    expect([first.status, again.status]).toEqual([200, 200]);
    expect(again.body.data).toEqual(first.body.data);
    expect(first.body.data).toMatchObject({
      status: 'CANCELLED',
      canCancel: false,
      canReschedule: false,
    });
    expect(await prisma.booking.findFirstOrThrow()).toMatchObject({
      status: 'CANCELLED',
      cancelledBy: 'invitee',
      cancelReason: 'Something came up',
      icsSequence: 1,
      version: 2,
    });
    const ics = await request(server).get(
      new URL(created.icsUrl).pathname + new URL(created.icsUrl).search,
    );
    expect(ics.text).toContain('METHOD:CANCEL');
    expect((await book(at(10), 'kim@example.com')).status).toBe(201);
    expect((await prisma.domainEvent.findMany()).map((e) => e.type)).toContain('booking.cancelled');
  });

  it('refuses inside the cancel notice', async () => {
    const token = tokenOf((await book()).body.data.manageUrl as string);
    await prisma.eventTypeSettings.update({
      where: { eventTypeId: event.id },
      data: { cancelMinNoticeMin: 7 * 24 * 60 },
    });

    const res = await cancel(token);

    expect(res.body.error).toMatchObject({ code: 'POLICY_VIOLATION', details: { rule: 'notice' } });
  });
});

describe('logs', () => {
  it('never contain a raw manage token', async () => {
    const token = tokenOf((await book()).body.data.manageUrl as string);
    logLines.length = 0;

    await manage(token);
    await reschedule(token, at(14));

    expect(logLines.length).toBeGreaterThan(0);
    expect(logLines.join('\n')).not.toContain(token);
  });
});

describe('reschedules under owner-wide rules (Phase 9 M5)', () => {
  it('moves a booking within a full day: its own row does not count toward the limit', async () => {
    await prisma.globalRule.create({
      data: { ownerId, type: 'MAX_MEETINGS_PER_DAY', config: { limit: 2 } },
    });
    const token = tokenOf((await book(at(10))).body.data.manageUrl as string);
    await book(at(11), 'kim@example.com');

    const third = await book(at(15), 'lee@example.com');
    const moved = await reschedule(token, at(14));

    expect(third.status).toBe(409);
    expect(third.body.error.details).toMatchObject({
      reason: 'GLOBAL_RULE',
      rule: 'MAX_MEETINGS_PER_DAY',
    });
    expect(moved.status).toBe(201);
    expect(moved.body.data.startUtc).toBe(at(14));
  });

  it('refuses moving onto a meeting-free day and keeps the original', async () => {
    await prisma.globalRule.create({
      data: { ownerId, type: 'MEETING_FREE_WEEKDAYS', config: { weekdays: [2] } },
    });
    const token = tokenOf((await book(at(10))).body.data.manageUrl as string);

    const res = await reschedule(token, '2026-10-06T10:00:00Z'); // Tuesday

    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({
      code: 'BOOKING_LIMIT_REACHED',
      details: { reason: 'GLOBAL_RULE', rule: 'MEETING_FREE_WEEKDAYS' },
    });
    expect(
      await prisma.booking.findFirstOrThrow({ where: { startUtc: new Date(at(10)) } }),
    ).toMatchObject({ status: 'CONFIRMED' });
  });
});
