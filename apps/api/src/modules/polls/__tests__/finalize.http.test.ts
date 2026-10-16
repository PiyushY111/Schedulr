import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';

import type { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { EventType, PrismaClient } from '@scheduler/db';
import { fromIsoUtc } from '@scheduler/scheduling';
import {
  createBusyBlock,
  createCalendar,
  createCalendarConnection,
  createEventType,
  createOwner,
  createSchedule,
  flushTestRedis,
  truncateAll,
} from '@scheduler/testing';

import { authClient } from '../../../__tests__/auth-client';
import type { AuthClient } from '../../../__tests__/auth-client';
import { appWith, testEnv } from '../../../__tests__/helpers';
import type { Clock } from '../../../lib/clock';

/** Phase 11 M5 against real Postgres and Redis: a poll option becomes one real booking. */

/** Wednesday 2026-10-14 12:00 UTC; the owner (UTC) works Mon–Fri 09–17. */
const START = fromIsoUtc('2026-10-14T12:00:00Z');
const DAY_MS = 86_400_000;
const PASSWORD = 'violet-teapot-orbit-42';
const EMAIL = 'host@example.test';
const DEADLINE = '2026-10-16T12:00:00Z';
const OPTIONS = ['2026-10-19T09:00:00Z', '2026-10-19T11:00:00Z', '2026-10-20T09:00:00Z'];
const POOL_SIZE = 25;

let prisma: PrismaClient;
let redis: Redis;
let server: Server;
let ownerId: string;
let username: string;
let intro: EventType;
let owner: AuthClient;
let now = START;
let round = 0;
const clock: Clock = { now: () => now };
let queued: { name: string; data: { kind: string; to: string } }[] = [];
const emailQueue = {
  name: 'email',
  add: (name: string, data: unknown) => {
    queued.push({ name, data: data as (typeof queued)[number]['data'] });
    return Promise.resolve({ id: String(queued.length) });
  },
} as unknown as Queue;

const app = () => appWith({ env: testEnv(), prisma, redis, clock, emailQueue });
const ip = (n = 1) => `198.51.${String(round)}.${String(n)}`;

interface Poll {
  id: string;
  token: string;
  options: string[];
}

async function createPoll(overrides: Record<string, unknown> = {}): Promise<Poll> {
  const res = await owner.post('/api/v1/polls', {
    title: 'Quarterly planning',
    durationMin: 60,
    location: null,
    timeZone: 'UTC',
    deadline: DEADLINE,
    options: OPTIONS.map((startUtc) => ({ startUtc })),
    ...overrides,
  });
  expect(res.status).toBe(201);
  const data = res.body.data as { id: string; url: string; options: { id: string }[] };
  return {
    id: data.id,
    token: data.url.split('/p/')[1] ?? '',
    options: data.options.map((option) => option.id),
  };
}

/** Ann: yes on the first option; Ben: if needed; Cat: no. */
async function vote(poll: Poll) {
  const choice = (first: string) =>
    poll.options.map((optionId, index) => ({ optionId, choice: index === 0 ? first : 'NO' }));
  for (const [n, [name, first]] of [
    ['Ann', 'YES'],
    ['Ben', 'IF_NEEDED'],
    ['Cat', 'NO'],
  ].entries()) {
    const res = await request(server)
      .post(`/api/v1/public/polls/${poll.token}/votes`)
      .set('X-Forwarded-For', ip(n + 1))
      .send({
        name,
        email: `${(name ?? '').toLowerCase()}@test.dev`,
        choices: choice(first ?? ''),
      });
    expect(res.status).toBe(201);
  }
  queued = [];
}

const finalize = (poll: Poll, body: Record<string, unknown> = {}) =>
  owner.post(`/api/v1/polls/${poll.id}/finalize`, { optionId: poll.options[0], ...body });

const publicSlotsOn = async (date: string) => {
  const res = await request(server)
    .get(`/api/v1/public/${username}/${intro.slug}/slots?from=${date}&to=${date}&tz=UTC`)
    .set('X-Forwarded-For', ip(200));
  return (res.body.data.days as { slots: { start: string }[] }[]).flatMap((day) =>
    day.slots.map((slot) => slot.start),
  );
};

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
  now = START;
  round += 1;
  queued = [];
  const { user } = await createOwner(prisma, { email: EMAIL, password: PASSWORD, timeZone: 'UTC' });
  ({ id: ownerId, username } = user);
  await createSchedule(prisma, ownerId, {
    isDefault: true,
    rules: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, startMinute: 540, endMinute: 1020 })),
  });
  intro = await createEventType(prisma, ownerId, {
    settings: { minNoticeMin: 0, windowType: 'INDEFINITE', windowRollingDays: null },
  });
  owner = await authClient(app());
  await owner.post('/api/v1/auth/login', { email: EMAIL, password: PASSWORD });
});

describe('POST /polls/:id/finalize', () => {
  it('books the option through the booking service, with yes/if-needed voters attending', async () => {
    const poll = await createPoll();
    await vote(poll);

    const res = await finalize(poll);

    expect(res.status).toBe(201);
    const booking = await prisma.booking.findFirstOrThrow({
      include: { attendees: true, tokens: true },
    });
    expect(res.body.data.booking.uid).toBe(booking.uid);
    expect([booking.title, booking.pollId, booking.startUtc.toISOString()]).toEqual([
      'Quarterly planning',
      poll.id,
      '2026-10-19T09:00:00.000Z',
    ]);
    expect(booking.attendees.map((attendee) => [attendee.name, attendee.isGuest]).sort()).toEqual([
      ['Ann', false],
      ['Ben', true],
    ]);
    expect(booking.tokens.map((token) => token.purpose).sort()).toEqual(['ICS', 'MANAGE']);
    // booking.created drives the calendar job, confirmation emails and reminders (outbox).
    expect(await prisma.domainEvent.count({ where: { type: 'booking.created' } })).toBe(1);
    const stored = await prisma.poll.findUniqueOrThrow({ where: { id: poll.id } });
    expect([stored.status, stored.finalizedOptionId, stored.bookingId]).toEqual([
      'FINALIZED',
      poll.options[0],
      booking.id,
    ]);
  });

  it('emails every voter once: attendees through the booking, the others a "time chosen" note', async () => {
    const poll = await createPoll();
    await vote(poll);

    await finalize(poll);

    expect(queued.map((job) => [job.data.kind, job.data.to])).toEqual([
      ['finalized', 'cat@test.dev'],
    ]);
  });

  it('consumes the option’s hold, releases the others, and the public page shows them again', async () => {
    const poll = await createPoll({ holdSlots: true });
    await vote(poll);
    expect(await publicSlotsOn('2026-10-20')).not.toContain(OPTIONS[2]);

    await finalize(poll);

    expect(await prisma.slotHold.count({ where: { releasedAt: null } })).toBe(0);
    expect(await publicSlotsOn('2026-10-20')).toContain(OPTIONS[2]);
    expect(await publicSlotsOn('2026-10-19')).not.toContain(OPTIONS[0]);
  });

  it('10 concurrent finalizes (same or different options) → exactly one booking, the rest 409', async () => {
    const poll = await createPoll({ holdSlots: true });
    await vote(poll);
    // Only option 0 has YES/IF_NEEDED voters, so the others need attendees chosen explicitly.
    const voterIds = (await prisma.pollVoter.findMany({ select: { id: true } })).map((v) => v.id);

    const responses = await Promise.all(
      Array.from({ length: 10 }, (_, n) =>
        finalize(poll, { optionId: poll.options[n % 3], attendeeVoterIds: voterIds }),
      ),
    );

    expect(responses.filter((res) => res.status === 201)).toHaveLength(1);
    expect(responses.filter((res) => res.status === 409)).toHaveLength(9);
    expect(await prisma.booking.count()).toBe(1);
  });

  it('answers 409 SLOT_HELD when a snippet holds the chosen time; the poll stays open', async () => {
    const poll = await createPoll();
    await vote(poll);
    await prisma.slotHold.create({
      data: {
        ownerId,
        source: 'SNIPPET',
        sourceId: randomUUID(),
        optionRef: '0',
        startUtc: new Date(OPTIONS[0] ?? ''),
        endUtc: new Date(fromIsoUtc(OPTIONS[0] ?? '') + 3_600_000),
        expiresAt: new Date(START + DAY_MS),
        createdAt: new Date(START),
      },
    });

    const res = await finalize(poll);

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('SLOT_HELD');
    expect((await prisma.poll.findUniqueOrThrow({ where: { id: poll.id } })).status).toBe('OPEN');
    expect(await prisma.booking.count()).toBe(0);
  });

  it('answers 409 when the time became busy; the poll stays open and keeps its holds', async () => {
    const poll = await createPoll({ holdSlots: true });
    await vote(poll);
    const connection = await createCalendarConnection(prisma, ownerId);
    const calendar = await createCalendar(prisma, connection, {
      checkConflicts: true,
      lastSyncedAt: new Date(START),
    });
    await createBusyBlock(prisma, calendar.id, {
      startUtc: new Date(OPTIONS[0] ?? ''),
      endUtc: new Date(fromIsoUtc(OPTIONS[0] ?? '') + 3_600_000),
    });

    const res = await finalize(poll);

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('SLOT_TAKEN');
    expect((await prisma.poll.findUniqueOrThrow({ where: { id: poll.id } })).status).toBe('OPEN');
    expect(await prisma.slotHold.count({ where: { releasedAt: null } })).toBe(3);
    expect(await prisma.booking.count()).toBe(0);
  });

  it('allows a closed poll, refuses a cancelled one (409) and a time already started (400)', async () => {
    // Its own times: once booked, they could no longer be offered by the polls created below.
    const closed = await createPoll({
      options: ['2026-10-21T09:00:00Z', '2026-10-21T11:00:00Z', '2026-10-21T13:00:00Z'].map(
        (startUtc) => ({ startUtc }),
      ),
    });
    await vote(closed);
    await prisma.poll.update({
      where: { id: closed.id },
      data: { status: 'CLOSED', closedAt: new Date(fromIsoUtc(DEADLINE)) },
    });
    now = fromIsoUtc(DEADLINE) + DAY_MS;

    expect((await finalize(closed)).status).toBe(201);
    const cancelled = await createPoll({ title: 'Cancelled', deadline: '2026-10-18T09:00:00Z' });
    await owner.post(`/api/v1/polls/${cancelled.id}/cancel`);
    expect((await finalize(cancelled)).status).toBe(409);

    const late = await createPoll({ title: 'Late', deadline: '2026-10-18T09:00:00Z' });
    await vote(late);
    now = fromIsoUtc(OPTIONS[0] ?? '') + 60_000;
    expect((await finalize(late)).status).toBe(400);
  });
});

describe('GET /polls/:id/availability', () => {
  it('re-checks each option with the poll’s own holds aside', async () => {
    const poll = await createPoll({ holdSlots: true });
    await prisma.booking.create({
      data: {
        uid: 'B'.repeat(22),
        hostId: ownerId,
        eventTypeId: intro.id,
        inviteeTimeZone: 'UTC',
        title: 'Walk-in',
        icsUid: 'walk-in@scheduler.test',
        // The owner booked over the third option's hold from the owner calendar (D7).
        startUtc: new Date(OPTIONS[2] ?? ''),
        endUtc: new Date(fromIsoUtc(OPTIONS[2] ?? '') + 1_800_000),
        durationMin: 30,
      },
    });

    const res = await owner.get(`/api/v1/polls/${poll.id}/availability`);

    expect(res.body.data).toEqual([
      { optionId: poll.options[0], free: true, reason: null },
      { optionId: poll.options[1], free: true, reason: null },
      { optionId: poll.options[2], free: false, reason: 'taken' },
    ]);
  });
});
