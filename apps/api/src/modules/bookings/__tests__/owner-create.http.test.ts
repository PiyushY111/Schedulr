import { randomUUID } from 'node:crypto';

import { Redis } from 'ioredis';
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
import { fixedClock } from '../../../lib/clock';
import { CSRF_HEADER } from '../../../middleware/csrf';

/** Phase 9 M9: the owner books someone from the calendar (`POST /bookings`). */
const NOW = fromIsoUtc('2026-10-01T12:00:00Z');
/** Monday 10:00 UTC, inside Mon–Fri 09–17. */
const TEN = '2026-10-05T10:00:00Z';
/** Monday 20:00 UTC, outside working hours. */
const EVENING = '2026-10-05T20:00:00Z';
const EMAIL = 'owner-create@example.com';
const PASSWORD = 'violet-teapot-orbit-42';

let prisma: PrismaClient;
let redis: Redis;
let client: AuthClient;
let ownerId: string;
let intro: EventType;

const app = () => appWith({ env: testEnv(), prisma, redis, clock: fixedClock(NOW) });

const body = (overrides: Record<string, unknown> = {}) => ({
  eventTypeId: intro.id,
  startUtc: TEN,
  durationMin: 30,
  timeZone: 'UTC',
  form: { name: 'Asha Rao', email: 'asha@example.com' },
  ...overrides,
});

const post = (payload: object, key: string | null = randomUUID()) => {
  let call = client.agent
    .post('/api/v1/bookings')
    .set('X-Forwarded-For', '203.0.113.90')
    .set(CSRF_HEADER, client.csrfToken);
  if (key !== null) call = call.set('Idempotency-Key', key);
  return call.send(payload);
};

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
  const { user } = await createOwner(prisma, { email: EMAIL, password: PASSWORD });
  ownerId = user.id;
  await createSchedule(prisma, ownerId, {
    isDefault: true,
    rules: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, startMinute: 540, endMinute: 1020 })),
  });
  intro = await createEventType(prisma, ownerId, {
    durations: [30],
    defaultDuration: 30,
    settings: { minNoticeMin: 0, windowType: 'INDEFINITE', windowRollingDays: null },
  });
  client = await authClient(app(), '203.0.113.90');
  await client.post('/api/v1/auth/login', { email: EMAIL, password: PASSWORD });
});

describe('POST /bookings (owner)', () => {
  it('books an open time like the booking page does', async () => {
    const res = await post(body());

    expect(res.status).toBe(201);
    const stored = await prisma.booking.findUniqueOrThrow({
      where: { uid: (res.body as { data: { uid: string } }).data.uid },
      include: { attendees: true },
    });
    expect(stored).toMatchObject({ hostId: ownerId, status: 'CONFIRMED' });
    expect(stored.attendees[0]).toMatchObject({ name: 'Asha Rao', email: 'asha@example.com' });
  });

  it('answers outside working hours with an overridable 409, then books with override', async () => {
    const refused = await post(body({ startUtc: EVENING }));

    expect(refused.status).toBe(409);
    expect(refused.body.error).toMatchObject({
      code: 'SLOT_UNAVAILABLE',
      details: { overridable: true, reason: 'OUTSIDE_AVAILABILITY' },
    });

    const forced = await post(body({ startUtc: EVENING, override: true }));
    expect(forced.status).toBe(201);
  });

  it('names the rule when a scheduling rule refuses', async () => {
    await prisma.globalRule.create({
      data: { ownerId, type: 'MAX_MEETINGS_PER_DAY', config: { limit: 1 } },
    });
    await createBooking(
      prisma,
      { hostId: ownerId, eventTypeId: intro.id },
      { startUtc: new Date('2026-10-05T14:00:00Z') },
    );

    const res = await post(body());

    expect(res.status).toBe(409);
    expect(res.body.error.details).toMatchObject({
      overridable: true,
      reason: 'GLOBAL_RULE',
      rule: 'MAX_MEETINGS_PER_DAY',
    });
  });

  it('never double-books, even with override', async () => {
    await createBooking(
      prisma,
      { hostId: ownerId, eventTypeId: intro.id },
      { startUtc: new Date(TEN) },
    );

    const res = await post(body({ override: true }));

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('SLOT_TAKEN');
  });

  it('validates the form with the event schema, and needs an Idempotency-Key', async () => {
    const invalid = await post(body({ form: { name: '', email: 'nope' } }));
    const keyless = await post(body(), null);

    expect(invalid.status).toBe(400);
    expect(keyless.status).toBe(400);
  });

  it("is a 404 for another owner's event type", async () => {
    const res = await post(body({ eventTypeId: randomUUID() }));

    expect(res.status).toBe(404);
  });

  it('needs an event type id (400)', async () => {
    const { eventTypeId: _omitted, ...rest } = body();

    const res = await post(rest);

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
  });

  it('replays a retried request with the same key; a different body with it is 422', async () => {
    const key = randomUUID();

    const first = await post(body(), key);
    const retry = await post(body(), key);
    const changed = await post(body({ startUtc: '2026-10-05T11:00:00Z' }), key);

    expect([first.status, retry.status, changed.status]).toEqual([201, 201, 422]);
    expect(retry.body.data.uid).toBe(first.body.data.uid);
    expect(await prisma.booking.count()).toBe(1);
  });
});
