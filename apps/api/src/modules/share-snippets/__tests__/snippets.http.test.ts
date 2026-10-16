import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';

import { Redis } from 'ioredis';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { EventType, PrismaClient } from '@scheduler/db';
import { fromIsoUtc } from '@scheduler/scheduling';
import type { CreatedSnippet } from '@scheduler/shared';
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
import type { Clock } from '../../../lib/clock';

/**
 * Phase 11 M6 against real Postgres and Redis: signed snippet links never book on GET, book once
 * through the one booking transaction, consume their hold and release the others.
 */

/** Thursday 2026-10-01 12:00 UTC; the owner (UTC) works Mon–Fri 09–17. */
const START = fromIsoUtc('2026-10-01T12:00:00Z');
const HOUR_MS = 3_600_000;
const PASSWORD = 'violet-teapot-orbit-42';
const EMAIL = 'host@example.test';
const MONDAY = '2026-10-05';
const SCANNER_VISITS = 50;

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

const OPEN = { minNoticeMin: 0, windowType: 'INDEFINITE' as const, windowRollingDays: null };
const app = () => appWith({ env: testEnv(), prisma, redis, clock });
const slotAt = (hour: number, date = MONDAY) =>
  `${date}T${String(hour).padStart(2, '0')}:00:00.000Z`;
const anonymous = (index = 0) => `198.51.${String(round)}.${String(index + 1)}`;
const tokenOf = (url: string) => url.split('/q/')[1] ?? '';

async function createSnippet(body: Record<string, unknown> = {}) {
  const res = await owner.post('/api/v1/share-snippets', {
    eventTypeId: intro.id,
    slots: [10, 12, 14].map((hour) => ({ startUtc: slotAt(hour), durationMin: 30 })),
    timeZone: 'Asia/Kolkata',
    hold: true,
    ...body,
  });
  expect(res.status).toBe(201);
  const created = res.body.data as CreatedSnippet;
  return { ...created, tokens: created.links.map((link) => tokenOf(link.url)) };
}

function book(
  token: string,
  { startUtc = slotAt(10), index = 0 }: { startUtc?: string; index?: number } = {},
) {
  return request(server)
    .post('/api/v1/public/bookings')
    .set('X-Forwarded-For', anonymous(index))
    .set('Idempotency-Key', randomUUID())
    .send({
      shareSnippetToken: token,
      startUtc,
      durationMin: 30,
      timeZone: 'UTC',
      form: { name: `Invitee ${String(index)}`, email: `p${String(index)}@test.dev` },
    });
}

const visit = (token: string, index = 100) =>
  request(server).get(`/api/v1/public/q/${token}`).set('X-Forwarded-For', anonymous(index));

const liveHolds = () =>
  prisma.slotHold.count({
    where: { ownerId, source: 'SNIPPET', releasedAt: null, expiresAt: { gt: new Date(now) } },
  });

const bookings = () => prisma.booking.count({ where: { hostId: ownerId, status: 'CONFIRMED' } });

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
  const { user } = await createOwner(prisma, { email: EMAIL, password: PASSWORD, timeZone: 'UTC' });
  ({ id: ownerId, username } = user);
  await createSchedule(prisma, ownerId, {
    isDefault: true,
    rules: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, startMinute: 540, endMinute: 1020 })),
  });
  intro = await createEventType(prisma, ownerId, { title: 'Intro', settings: OPEN });
  owner = await authClient(app());
  await owner.post('/api/v1/auth/login', { email: EMAIL, password: PASSWORD });
});

describe('creating a snippet (real database)', () => {
  it('signs a link per time, holds each for 24 h, and returns HTML and text', async () => {
    const created = await createSnippet();

    expect(created.links).toHaveLength(3);
    expect(created.html).toContain('Pick a time for <strong>Intro</strong>');
    expect(created.text.split('\n').filter((line) => line.startsWith('• '))).toHaveLength(3);
    const holds = await prisma.slotHold.findMany({ where: { sourceId: created.snippetId } });
    expect(holds.map((hold) => hold.expiresAt.getTime())).toEqual([
      START + 24 * HOUR_MS,
      START + 24 * HOUR_MS,
      START + 24 * HOUR_MS,
    ]);
  });

  it('refuses a time that is already booked with 409, creating nothing', async () => {
    const first = await createSnippet({ hold: false });
    expect((await book(first.tokens[0] ?? '')).status).toBe(201);

    const res = await owner.post('/api/v1/share-snippets', {
      eventTypeId: intro.id,
      slots: [10, 15, 16].map((hour) => ({ startUtc: slotAt(hour), durationMin: 30 })),
      timeZone: 'UTC',
    });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('SLOT_UNAVAILABLE');
    expect(await prisma.shareSnippet.count()).toBe(1);
  });

  it('lists the owner’s snippets with their links', async () => {
    const created = await createSnippet();

    const res = await owner.get('/api/v1/share-snippets');

    expect(res.status).toBe(200);
    expect(res.body.data.items[0]).toMatchObject({ id: created.snippetId, state: 'active' });
    expect(res.body.data.items[0].links[0].url).toBe(created.links[0]?.url);
  });
});

describe('opening a snippet link', () => {
  it(`${String(SCANNER_VISITS)} visits (mail scanners, previews) book and consume nothing`, async () => {
    const { tokens } = await createSnippet();

    for (let i = 0; i < SCANNER_VISITS; i += 1) {
      const res = await visit(tokens[1] ?? '', i % 5);
      expect(res.status).toBe(200);
      expect(res.body.data.snippet.status).toBe('available');
    }

    expect(await bookings()).toBe(0);
    expect(await liveHolds()).toBe(3);
  });

  it('is private: no cache, no index, no referrer', async () => {
    const { tokens } = await createSnippet();

    const res = await visit(tokens[0] ?? '');

    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    expect(res.headers['x-robots-tag']).toContain('noindex');
    expect(res.body.data.event.slug).toBe(intro.slug);
  });

  it('refuses a tampered token with 410 SNIPPET_INVALID', async () => {
    const { tokens } = await createSnippet();
    const token = tokens[0] ?? '';

    const res = await visit(`${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}`);

    expect(res.status).toBe(410);
    expect(res.body.error.code).toBe('SNIPPET_INVALID');
  });
});

describe('booking through a snippet link', () => {
  it('must book the signed time (400 otherwise), then consumes its hold and releases the rest', async () => {
    const created = await createSnippet();
    const token = created.tokens[1] ?? '';

    const wrong = await book(token, { startUtc: slotAt(10) });
    expect(wrong.status).toBe(400);

    const res = await book(token, { startUtc: slotAt(12) });

    expect(res.status).toBe(201);
    const booking = await prisma.booking.findFirstOrThrow();
    const snippet = await prisma.shareSnippet.findUniqueOrThrow({
      where: { id: created.snippetId },
    });
    expect([snippet.bookingId, booking.shareSnippetId]).toEqual([booking.id, snippet.id]);
    expect(await liveHolds()).toBe(0);
  });

  it('books once: the other links fall back to alternatives and refuse with 410', async () => {
    const { tokens } = await createSnippet();
    expect((await book(tokens[0] ?? '')).status).toBe(201);

    const page = await visit(tokens[2] ?? '');
    const second = await book(tokens[2] ?? '', { startUtc: slotAt(14), index: 1 });

    expect(page.body.data.snippet.status).toBe('used');
    expect(page.body.data.snippet.alternatives.length).toBeGreaterThan(0);
    expect(second.status).toBe(410);
    expect(second.body.error.code).toBe('LINK_USED');
    expect(await bookings()).toBe(1);
  });

  it('two links booked at once → exactly one booking', async () => {
    const { tokens } = await createSnippet();

    const responses = await Promise.all([
      book(tokens[0] ?? '', { startUtc: slotAt(10), index: 0 }),
      book(tokens[1] ?? '', { startUtc: slotAt(12), index: 1 }),
      book(tokens[2] ?? '', { startUtc: slotAt(14), index: 2 }),
    ]);

    expect(responses.filter((res) => res.status === 201)).toHaveLength(1);
    expect(await bookings()).toBe(1);
  });

  it('hides held times from normal booking until the hold ends at holdUntil (no job)', async () => {
    await createSnippet();
    const normal = (index: number) =>
      request(server)
        .post(`/api/v1/public/bookings/${username}/${intro.slug}`)
        .set('X-Forwarded-For', anonymous(index))
        .set('Idempotency-Key', randomUUID())
        .send({
          startUtc: slotAt(10),
          durationMin: 30,
          timeZone: 'UTC',
          form: { name: 'Someone', email: 'someone@test.dev' },
        });

    const held = await normal(10);
    now = START + 24 * HOUR_MS + 1;
    const free = await normal(11);

    expect(held.status).toBe(409);
    expect(held.body.error.code).toBe('SLOT_HELD');
    expect(free.status).toBe(201);
  });
});

describe('revoking a snippet', () => {
  it('releases its holds; its links fall back and cannot book', async () => {
    const created = await createSnippet();

    const res = await owner.post(`/api/v1/share-snippets/${created.snippetId}/revoke`, {});
    const page = await visit(created.tokens[0] ?? '');
    const attempt = await book(created.tokens[0] ?? '');

    expect(res.status).toBe(200);
    expect(res.body.data.state).toBe('revoked');
    expect(await liveHolds()).toBe(0);
    expect(page.body.data.snippet.status).toBe('revoked');
    expect(attempt.status).toBe(410);
    expect(attempt.body.error.code).toBe('LINK_REVOKED');
  });
});

describe('POST /public/bookings routing', () => {
  it('passes bodies without a snippet token on to the single-use link route', async () => {
    const res = await request(server)
      .post('/api/v1/public/bookings')
      .set('X-Forwarded-For', anonymous(50))
      .set('Idempotency-Key', randomUUID())
      .send({ startUtc: slotAt(10), durationMin: 30, timeZone: 'UTC', form: {} });

    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toContain('singleUseToken');
  });
});
