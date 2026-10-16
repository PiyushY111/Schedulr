import type { Server } from 'node:http';

import type { Queue } from 'bullmq';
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

import { authClient } from '../../../__tests__/auth-client';
import type { AuthClient } from '../../../__tests__/auth-client';
import { appWith, testEnv } from '../../../__tests__/helpers';
import type { Clock } from '../../../lib/clock';

/** Phase 11 M4 against real Postgres and Redis: create, hold, vote, edit, close. */

/** Wednesday 2026-10-14 12:00 UTC; the owner (UTC) works Mon–Fri 09–17. */
const START = fromIsoUtc('2026-10-14T12:00:00Z');
const HOUR_MS = 3_600_000;
const PASSWORD = 'violet-teapot-orbit-42';
const EMAIL = 'host@example.test';
const DEADLINE = '2026-10-16T12:00:00Z';
const OPTIONS = ['2026-10-19T09:00:00Z', '2026-10-19T11:00:00Z', '2026-10-20T09:00:00Z'];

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
/** Emails the API queued (the worker is not running here). */
let queued: { name: string; data: { kind: string; to: string; data: { link?: string } } }[] = [];
const emailQueue = {
  name: 'email',
  add: (name: string, data: unknown) => {
    queued.push({ name, data: data as (typeof queued)[number]['data'] });
    return Promise.resolve({ id: String(queued.length) });
  },
} as unknown as Queue;

const app = (env = testEnv()) => appWith({ env, prisma, redis, clock, emailQueue });
const ip = (n = 1) => `198.51.${String(round)}.${String(n)}`;

const pollBody = (overrides: Record<string, unknown> = {}) => ({
  title: 'Quarterly planning',
  durationMin: 60,
  location: null,
  timeZone: 'UTC',
  deadline: DEADLINE,
  options: OPTIONS.map((startUtc) => ({ startUtc })),
  ...overrides,
});

async function createPoll(overrides: Record<string, unknown> = {}) {
  const res = await owner.post('/api/v1/polls', pollBody(overrides));
  return {
    res,
    token: res.status === 201 ? ((res.body.data.url as string).split('/p/')[1] ?? '') : '',
  };
}

const pub = (path: string, n = 100) =>
  request(server).get(`/api/v1/public/polls/${path}`).set('X-Forwarded-For', ip(n));

async function optionIds(token: string): Promise<string[]> {
  return ((await pub(token)).body.data.options as { id: string }[]).map((option) => option.id);
}

function vote(token: string, body: Record<string, unknown>, n = 1) {
  return request(server)
    .post(`/api/v1/public/polls/${token}/votes`)
    .set('X-Forwarded-For', ip(n))
    .send(body);
}

const allYes = (ids: string[]) => ids.map((optionId) => ({ optionId, choice: 'YES' }));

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

describe('POST /polls', () => {
  it('creates the poll, its hidden event and its options', async () => {
    const { res } = await createPoll();

    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ status: 'OPEN', optionCount: 3 });
    const hidden = await prisma.eventType.findFirstOrThrow({ where: { visibility: 'HIDDEN' } });
    expect(hidden.title).toBe('Quarterly planning');
  });

  it.each([
    ['fewer than 3 times', { options: OPTIONS.slice(0, 2).map((startUtc) => ({ startUtc })) }],
    [
      'more than 10 times',
      {
        options: Array.from({ length: 11 }, (_, day) => ({
          startUtc: `2026-10-${String(19 + (day % 5)).padStart(2, '0')}T${String(9 + Math.floor(day / 5))}:00:00Z`,
        })),
      },
    ],
    [
      'overlapping times',
      {
        options: ['2026-10-19T09:00:00Z', '2026-10-19T09:30:00Z', OPTIONS[2]].map((startUtc) => ({
          startUtc,
        })),
      },
    ],
    [
      'a time before the deadline (plus an hour)',
      {
        options: ['2026-10-16T12:30:00Z', OPTIONS[1], OPTIONS[2]].map((startUtc) => ({ startUtc })),
      },
    ],
  ])('refuses %s with 400', async (_label, overrides) => {
    const { res } = await createPoll(overrides);

    expect(res.status).toBe(400);
    expect(await prisma.poll.count()).toBe(0);
  });

  it('answers 409 naming a time that is booked, and leaves nothing behind', async () => {
    await createBooking(
      prisma,
      { hostId: ownerId, eventTypeId: intro.id },
      { startUtc: new Date(OPTIONS[1] ?? ''), durationMin: 30 },
    );

    const { res } = await createPoll();

    expect(res.status).toBe(409);
    expect(res.body.error.details.unavailable).toEqual([{ startUtc: OPTIONS[1], reason: 'taken' }]);
    expect(await prisma.poll.count()).toBe(0);
    expect(await prisma.eventType.count({ where: { visibility: 'HIDDEN' } })).toBe(0);
  });

  it('holds the times until the deadline when asked: the public page hides them', async () => {
    const slots = async () => {
      const res = await request(server)
        .get(`/api/v1/public/${username}/${intro.slug}/slots?from=2026-10-19&to=2026-10-19&tz=UTC`)
        .set('X-Forwarded-For', ip(150));
      return (res.body.data.days as { slots: { start: string }[] }[]).flatMap((day) =>
        day.slots.map((slot) => slot.start),
      );
    };

    expect(await slots()).toContain(OPTIONS[0]);
    await createPoll({ holdSlots: true });

    expect(await prisma.slotHold.count({ where: { source: 'POLL' } })).toBe(3);
    expect(await slots()).not.toContain(OPTIONS[0]);
  });

  it('does not hold anything by default', async () => {
    await createPoll();

    expect(await prisma.slotHold.count()).toBe(0);
  });

  it('emails each invitee a personal link', async () => {
    await createPoll({ invitees: [{ name: 'Sam Lee', email: 'sam@example.test' }] });

    expect(queued).toEqual([
      expect.objectContaining({
        name: 'poll-email',
        data: expect.objectContaining({ kind: 'invite', to: 'sam@example.test' }) as unknown,
      }),
    ]);
  });

  it('never changes options after creation (PATCH refuses them)', async () => {
    const { res } = await createPoll();

    const patch = await owner.patch(`/api/v1/polls/${res.body.data.id as string}`, {
      options: [{ startUtc: OPTIONS[0] }],
    });

    expect(patch.status).toBe(400);
  });
});

describe('public voting', () => {
  it('votes, sends the receipt, and the edit link replaces the answers', async () => {
    const { token } = await createPoll();
    const ids = await optionIds(token);

    const first = await vote(token, { name: 'Sam', email: 'sam@test.dev', choices: allYes(ids) });
    const editToken = (first.body.data.editUrl as string).split('/v/')[1] ?? '';
    const changed = await request(server)
      .put(`/api/v1/public/polls/${token}/votes/${editToken}`)
      .set('X-Forwarded-For', ip(2))
      .send({ choices: ids.map((optionId) => ({ optionId, choice: 'NO' })) });
    const own = await pub(`${token}/votes/${editToken}`);

    expect(first.status).toBe(201);
    expect(queued.at(-1)?.data.kind).toBe('vote-receipt');
    expect(changed.status).toBe(200);
    expect(own.body.data.choices.every((item: { choice: string }) => item.choice === 'NO')).toBe(
      true,
    );
    expect((await pub(token)).body.data.options[0].counts).toEqual({ yes: 0, ifNeeded: 0, no: 1 });
  });

  it('answers 409 for an email that already voted and emails a fresh edit link', async () => {
    const { token } = await createPoll();
    const ids = await optionIds(token);
    await vote(token, { name: 'Sam', email: 'sam@test.dev', choices: allYes(ids) });
    queued = [];

    const again = await vote(
      token,
      { name: 'Sam', email: 'SAM@test.dev', choices: allYes(ids) },
      2,
    );

    expect(again.status).toBe(409);
    expect(again.body.data).toBeUndefined();
    expect(queued).toHaveLength(1);
    expect(queued[0]?.data.data.link).toMatch(new RegExp(`/p/${token}/v/`));
  });

  it('answers 404 for an unknown edit link', async () => {
    const { token } = await createPoll();

    expect((await pub(`${token}/votes/${'x'.repeat(43)}`)).status).toBe(404);
  });

  it('refuses votes after the deadline, and when closed or finalized (410)', async () => {
    const { res, token } = await createPoll();
    const ids = await optionIds(token);
    const body = { name: 'Sam', email: 'sam@test.dev', choices: allYes(ids) };

    now = fromIsoUtc(DEADLINE) + HOUR_MS;
    const late = await vote(token, body);
    now = START;
    await prisma.poll.update({
      where: { id: res.body.data.id as string },
      data: { status: 'CLOSED', closedAt: new Date(START) },
    });
    const closed = await vote(token, body, 2);

    expect([late.status, late.body.error.code]).toEqual([410, 'POLL_CLOSED']);
    expect([closed.status, closed.body.error.code]).toEqual([410, 'POLL_CLOSED']);
  });

  it('limits votes per IP (429)', async () => {
    const { token } = await createPoll();
    const ids = await optionIds(token);

    const statuses: number[] = [];
    for (let n = 0; n < 31; n += 1) {
      const res = await vote(token, {
        name: `Voter ${String(n)}`,
        email: `v${String(n)}@test.dev`,
        choices: allYes(ids),
      });
      statuses.push(res.status);
    }

    expect(statuses.at(-1)).toBe(429);
  });

  it('wants the bot checks when bot protection is on (400 without them)', async () => {
    const guarded = app(
      testEnv({
        BOT_PROTECTION_ENABLED: 'true',
        TURNSTILE_SITE_KEY: '1x00000000000000000000AA',
        TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA',
      }),
    );
    const { token } = await createPoll();
    const ids = await optionIds(token);

    const page = await request(guarded)
      .get(`/api/v1/public/polls/${token}`)
      .set('X-Forwarded-For', ip(60));
    const res = await request(guarded)
      .post(`/api/v1/public/polls/${token}/votes`)
      .set('X-Forwarded-For', ip(61))
      .send({ name: 'Sam', email: 'sam@test.dev', choices: allYes(ids) });

    expect(page.body.data.botCheck.turnstileSiteKey).toBe('1x00000000000000000000AA');
    expect(res.status).toBe(400);
  });
});

describe('owner changes', () => {
  it('cancels: frees the holds, emails the voters, and the public page is gone', async () => {
    const { res, token } = await createPoll({ holdSlots: true });
    const ids = await optionIds(token);
    await vote(token, { name: 'Sam', email: 'sam@test.dev', choices: allYes(ids) });
    queued = [];

    const cancelled = await owner.post(`/api/v1/polls/${res.body.data.id as string}/cancel`);

    expect(cancelled.body.data.status).toBe('CANCELLED');
    expect(await prisma.slotHold.count({ where: { releasedAt: null } })).toBe(0);
    expect(queued.map((job) => job.data.kind)).toEqual(['cancelled']);
    expect((await pub(token)).status).toBe(410);
  });

  it('lists polls with vote counts', async () => {
    const { token } = await createPoll();
    await vote(token, {
      name: 'Sam',
      email: 'sam@test.dev',
      choices: allYes(await optionIds(token)),
    });

    const list = await owner.get('/api/v1/polls');

    expect(list.body.data).toEqual([
      expect.objectContaining({ title: 'Quarterly planning', voterCount: 1, votedCount: 1 }),
    ]);
  });

  it('filters the list by status', async () => {
    await createPoll({ title: 'Open one' });
    const { res } = await createPoll({ title: 'Cancelled one' });
    await owner.post(`/api/v1/polls/${res.body.data.id as string}/cancel`);

    const cancelled = await owner.get('/api/v1/polls?status=CANCELLED');

    expect((cancelled.body.data as { title: string }[]).map((poll) => poll.title)).toEqual([
      'Cancelled one',
    ]);
  });

  it('renames an open poll, and its hidden event follows', async () => {
    const { res } = await createPoll();
    const id = res.body.data.id as string;

    const renamed = await owner.patch(`/api/v1/polls/${id}`, {
      title: 'Offsite planning',
      description: 'Bring ideas',
    });

    expect(renamed.status).toBe(200);
    expect(renamed.body.data).toMatchObject({
      title: 'Offsite planning',
      description: 'Bring ideas',
    });
    const poll = await prisma.poll.findUniqueOrThrow({
      where: { id },
      include: { eventType: true },
    });
    expect([poll.eventType.title, poll.eventType.description]).toEqual([
      'Offsite planning',
      'Bring ideas',
    ]);
  });

  it('moves the deadline later and keeps the holds until then; never earlier or too late', async () => {
    const { res } = await createPoll({ holdSlots: true });
    const id = res.body.data.id as string;
    const later = '2026-10-17T12:00:00Z';

    const moved = await owner.patch(`/api/v1/polls/${id}`, { deadline: later });
    const earlier = await owner.patch(`/api/v1/polls/${id}`, { deadline: DEADLINE });
    // Voting must close at least an hour before the first option (2026-10-19 09:00).
    const tooLate = await owner.patch(`/api/v1/polls/${id}`, { deadline: '2026-10-19T08:30:00Z' });

    expect(moved.status).toBe(200);
    expect(moved.body.data.deadline).toBe(later);
    const holds = await prisma.slotHold.findMany({ where: { releasedAt: null } });
    expect(holds.map((hold) => hold.expiresAt.toISOString())).toEqual(
      Array.from({ length: 3 }, () => '2026-10-17T12:00:00.000Z'),
    );
    expect([earlier.status, tooLate.status]).toEqual([400, 400]);
  });

  it('refuses changes to a poll that is no longer open (410), and cancel stays idempotent', async () => {
    const { res } = await createPoll();
    const id = res.body.data.id as string;
    await owner.post(`/api/v1/polls/${id}/cancel`);

    const edit = await owner.patch(`/api/v1/polls/${id}`, { title: 'Too late' });
    const again = await owner.post(`/api/v1/polls/${id}/cancel`);

    expect(edit.status).toBe(410);
    expect(edit.body.error.code).toBe('POLL_CLOSED');
    expect(again.status).toBe(200);
    expect(again.body.data.status).toBe('CANCELLED');
  });

  it('answers 404 for a poll that is not the owner’s', async () => {
    const res = await owner.get('/api/v1/polls/7d1c2b3a-0000-4000-8000-000000000099');

    expect(res.status).toBe(404);
  });
});
