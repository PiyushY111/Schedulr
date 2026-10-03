import type { Server } from 'node:http';

import { Redis } from 'ioredis';
import { pino } from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';
import { createUnsubscribeToken } from '@scheduler/email-engine/unsubscribe';
import { flushTestRedis, truncateAll } from '@scheduler/testing';

import { appWith, testEnv } from '../../../__tests__/helpers';
import { maskEmail } from '../unsubscribe.service';

let prisma: PrismaClient;
let redis: Redis;
let server: Server;
let ip = 0;
const env = testEnv();
const nextIp = () => `198.19.0.${String((ip += 1) % 250)}`;
const token = (email = 'sam@example.org') =>
  createUnsubscribeToken(
    { email, scope: 'REMINDER', ownerId: 'owner-1' },
    env.EMAIL_UNSUBSCRIBE_SECRET,
  );

beforeAll(async () => {
  prisma = createPrismaClient({ url: inject('databaseUrl') });
  redis = new Redis(inject('redisUrl'));
  server = appWith({ env, prisma, redis, logger: pino({ level: 'silent' }) }).listen(
    0,
    '127.0.0.1',
  );
  await new Promise<void>((resolve) => server.once('listening', resolve));
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
  await redis.quit();
  await prisma.$disconnect();
});

beforeEach(async () => {
  await truncateAll(prisma);
  await flushTestRedis(redis);
});

/** Exactly what Gmail/Outlook send: no cookie, no CSRF header, a form-encoded body. */
const oneClick = (value: string) =>
  request(server)
    .post(`/api/v1/email/unsubscribe/${value}`)
    .set('X-Forwarded-For', nextIp())
    .type('form')
    .send('List-Unsubscribe=One-Click');

describe('POST /api/v1/email/unsubscribe/:token (RFC 8058 one-click)', () => {
  it('works without cookies or a CSRF token: 200, no redirect, reminders suppressed', async () => {
    const res = await oneClick(token());

    expect(res.status).toBe(200);
    expect(res.headers.location).toBeUndefined();
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body).toEqual({
      success: true,
      data: { email: 's***@example.org', scope: 'REMINDER', unsubscribed: true },
    });
    expect(await prisma.suppression.findMany()).toMatchObject([
      { email: 'sam@example.org', scope: 'REMINDER', reason: 'UNSUBSCRIBE' },
    ]);
  });

  it('is idempotent', async () => {
    await oneClick(token());

    expect((await oneClick(token())).status).toBe(200);
    expect(await prisma.suppression.count()).toBe(1);
  });

  it('answers 404 to a tampered token and stores nothing', async () => {
    const res = await oneClick(`${token()}x`);

    expect(res.status).toBe(404);
    expect(res.body).toMatchObject({ success: false, error: { code: 'NOT_FOUND' } });
    expect(await prisma.suppression.count()).toBe(0);
  });
});

describe('GET /api/v1/email/unsubscribe/:token (confirm page data)', () => {
  it('returns the masked address and the scope without changing anything', async () => {
    const res = await request(server)
      .get(`/api/v1/email/unsubscribe/${token()}`)
      .set('X-Forwarded-For', nextIp());

    expect(res.status).toBe(200);
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    expect(res.body.data).toEqual({ email: 's***@example.org', scope: 'REMINDER' });
    expect(await prisma.suppression.count()).toBe(0);
  });

  it('answers 404 to a token signed with another secret', async () => {
    const forged = createUnsubscribeToken(
      { email: 'sam@example.org', scope: 'REMINDER', ownerId: 'o' },
      'x'.repeat(32),
    );

    expect(
      (
        await request(server)
          .get(`/api/v1/email/unsubscribe/${forged}`)
          .set('X-Forwarded-For', nextIp())
      ).status,
    ).toBe(404);
  });
});

describe('maskEmail', () => {
  it.each([
    ['sam@example.org', 's***@example.org'],
    ['a@example.org', 'a***@example.org'],
  ])('%s → %s', (email, masked) => {
    expect(maskEmail(email)).toBe(masked);
  });
});
