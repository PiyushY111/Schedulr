import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';

import { Redis } from 'ioredis';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject, vi } from 'vitest';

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
import { SITEVERIFY_URL } from '../../../lib/turnstile';
import { MIN_FILL_MS } from '../bot-guard';

/** Phase 8 M2 through the real app (Postgres + Redis); siteverify is stubbed at fetch. */
const NOW = fromIsoUtc('2026-10-01T12:00:00Z');
const TEN = '2026-10-05T10:00:00Z';

let prisma: PrismaClient;
let redis: Redis;
let server: Server;
let username: string;
let intro: EventType;
let now = NOW;
let ipCount = 0;
let ip = '';

const siteverify = vi.fn(() =>
  Promise.resolve(new Response(JSON.stringify({ success: true }), { status: 200 })),
);

const booking = {
  startUtc: TEN,
  durationMin: 30,
  timeZone: 'Asia/Kolkata',
  form: { name: 'Sam Invitee', email: 'sam@example.com' },
};

const book = (bot: Record<string, unknown> | undefined, key = randomUUID()) =>
  request(server)
    .post(`/api/v1/public/bookings/${username}/${intro.slug}`)
    .set('X-Forwarded-For', ip)
    .set('Idempotency-Key', key)
    .send(bot === undefined ? booking : { ...booking, bot });

async function formToken(): Promise<string> {
  const res = await request(server)
    .get(`/api/v1/public/${username}/${intro.slug}`)
    .set('X-Forwarded-For', ip);
  return String(res.body.data.botCheck.formToken);
}

beforeAll(async () => {
  prisma = createPrismaClient({ url: inject('databaseUrl') });
  redis = new Redis(inject('redisUrl'));
  vi.stubGlobal('fetch', siteverify);
  const env = testEnv({
    BOT_PROTECTION_ENABLED: 'true',
    TURNSTILE_SITE_KEY: '1x00000000000000000000AA',
    TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA',
  });
  const app = appWith({ env, prisma, redis, clock: { now: () => now } });
  server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
});

afterAll(async () => {
  vi.unstubAllGlobals();
  server.close();
  await prisma.$disconnect();
  await redis.quit();
});

beforeEach(async () => {
  await truncateAll(prisma);
  await flushTestRedis(redis);
  siteverify.mockClear();
  now = NOW;
  ipCount += 1;
  ip = `198.51.100.${String(ipCount)}`;
  const { user } = await createOwner(prisma, { name: 'Piyush Owner' });
  ({ username } = user);
  await createSchedule(prisma, user.id, {
    isDefault: true,
    rules: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, startMinute: 540, endMinute: 1020 })),
  });
  intro = await createEventType(prisma, user.id, {
    title: 'Intro call',
    durations: [30],
    defaultDuration: 30,
    locations: [{ kind: 'in_person', address: '221B Baker Street' }],
    settings: { minNoticeMin: 0, windowType: 'INDEFINITE', windowRollingDays: null },
  });
});

describe('booking bot protection (HTTP)', () => {
  it('hands the booking page a site key and a form token', async () => {
    const res = await request(server).get(`/api/v1/public/${username}/${intro.slug}`);

    expect(res.body.data.botCheck).toEqual({
      turnstileSiteKey: '1x00000000000000000000AA',
      formToken: expect.stringMatching(/^v1\./),
    });
  });

  it('refuses a scripted POST without the bot fields, generically', async () => {
    const res = await book(undefined);

    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({
      code: 'VALIDATION_FAILED',
      message: 'Please try again',
    });
    expect(res.body.error.details).toBeUndefined();
    expect(await prisma.booking.count()).toBe(0);
  });

  it('books a human (token + form filled after a few seconds) and verifies once', async () => {
    const token = await formToken();
    now += MIN_FILL_MS + 2_000;

    const res = await book({ formToken: token, turnstileToken: 'XXXX.DUMMY.TOKEN.XXXX' });

    expect(res.status).toBe(201);
    expect(siteverify).toHaveBeenCalledOnce();
    expect(siteverify.mock.calls[0]).toEqual([SITEVERIFY_URL, expect.anything()]);
  });

  it('answers an idempotent replay without calling siteverify again', async () => {
    const token = await formToken();
    now += MIN_FILL_MS + 2_000;
    const key = randomUUID();
    const bot = { formToken: token, turnstileToken: 'XXXX.DUMMY.TOKEN.XXXX' };
    const first = await book(bot, key);

    const replay = await book(bot, key);

    expect(replay.status).toBe(201);
    expect(replay.body.data.uid).toBe(first.body.data.uid);
    expect(siteverify).toHaveBeenCalledOnce();
  });

  it('refuses a filled honeypot without calling siteverify', async () => {
    const token = await formToken();
    now += MIN_FILL_MS + 2_000;

    const res = await book({ formToken: token, turnstileToken: 'x', website: 'spam' });

    expect(res.status).toBe(400);
    expect(siteverify).not.toHaveBeenCalled();
  });

  it('frees the Idempotency-Key after a refusal so a corrected retry can book', async () => {
    const token = await formToken();
    const key = randomUUID();
    await book({ formToken: token, turnstileToken: 'x' }, key).expect(400);
    now += MIN_FILL_MS + 2_000;

    const retry = await book({ formToken: token, turnstileToken: 'x' }, key);

    expect(retry.status).toBe(201);
  });
});
