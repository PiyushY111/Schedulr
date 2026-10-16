import type { Express } from 'express';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject, vi } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';
import { fromIsoUtc } from '@scheduler/scheduling';
import { flushTestRedis, truncateAll } from '@scheduler/testing';

import { authClient } from '../../../__tests__/auth-client';
import type { AuthClient } from '../../../__tests__/auth-client';
import { appWith, testEnv } from '../../../__tests__/helpers';
import { MIN_FILL_MS } from '../../bookings/bot-guard';

/** Multi-user (2026-10-16): open sign-up gets the booking form's bot checks. */
const NOW = fromIsoUtc('2026-10-01T12:00:00Z');

let prisma: PrismaClient;
let redis: Redis;
let app: Express;
let client: AuthClient;
let now = NOW;
let ipCount = 0;

const siteverify = vi.fn(() =>
  Promise.resolve(new Response(JSON.stringify({ success: true }), { status: 200 })),
);

const account = {
  email: 'new@example.com',
  password: 'violet-teapot-orbit-42',
  name: 'New Person',
  username: 'newperson',
  timeZone: 'Europe/London',
};

const signup = (bot: Record<string, unknown> | undefined) =>
  client.post('/api/v1/auth/signup', bot === undefined ? account : { ...account, bot });

async function challenge() {
  const res = await client.get('/api/v1/auth/signup/challenge');
  return res.body.data.botCheck as { turnstileSiteKey: string | null; formToken: string };
}

beforeAll(() => {
  prisma = createPrismaClient({ url: inject('databaseUrl') });
  redis = new Redis(inject('redisUrl'));
  vi.stubGlobal('fetch', siteverify);
  const env = testEnv({
    BOT_PROTECTION_ENABLED: 'true',
    TURNSTILE_SITE_KEY: '1x00000000000000000000AA',
    TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA',
  });
  app = appWith({ env, prisma, redis, clock: { now: () => now } });
});

afterAll(async () => {
  vi.unstubAllGlobals();
  await prisma.$disconnect();
  await redis.quit();
});

beforeEach(async () => {
  await truncateAll(prisma);
  await flushTestRedis(redis);
  siteverify.mockClear();
  now = NOW;
  ipCount += 1;
  client = await authClient(app, `198.51.100.${String(ipCount)}`);
});

describe('sign-up bot protection (HTTP)', () => {
  it('hands the sign-up page a site key and a form token, never cached', async () => {
    const res = await client.get('/api/v1/auth/signup/challenge');

    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.data.botCheck).toEqual({
      turnstileSiteKey: '1x00000000000000000000AA',
      formToken: expect.stringMatching(/^v1\./) as string,
    });
  });

  it('refuses a scripted sign-up without the bot fields, generically, and creates nobody', async () => {
    const res = await signup(undefined);

    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({
      code: 'VALIDATION_FAILED',
      message: 'Please try again',
    });
    expect(await prisma.user.count()).toBe(0);
  });

  it('refuses a filled honeypot and a form sent faster than a person could type', async () => {
    const { formToken } = await challenge();

    const honeypot = await signup({ formToken, turnstileToken: 'ok', website: 'spam.example' });
    now += MIN_FILL_MS - 1;
    const tooFast = await signup({ formToken, turnstileToken: 'ok' });

    expect([honeypot.status, tooFast.status]).toEqual([400, 400]);
    expect(await prisma.user.count()).toBe(0);
  });

  it('refuses a forged form token', async () => {
    const forged = `v1.${String(NOW)}.forged`;
    now += MIN_FILL_MS;

    expect((await signup({ formToken: forged, turnstileToken: 'ok' })).status).toBe(400);
  });

  it('creates the account for a person who passed the checks', async () => {
    const { formToken } = await challenge();
    now += MIN_FILL_MS;

    const res = await signup({ formToken, turnstileToken: 'solved' });

    expect(res.status).toBe(201);
    expect(res.body.data.me).toMatchObject({ username: 'newperson', isAdmin: false });
    expect(siteverify).toHaveBeenCalledOnce();
  });
});
