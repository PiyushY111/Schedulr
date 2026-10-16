import type { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject, vi } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';
import { createQueue, QueueName } from '@scheduler/jobs';
import type { SendAuthEmailPayload } from '@scheduler/jobs';
import { createOwner, flushTestRedis, truncateAll } from '@scheduler/testing';

import { authClient } from '../../../__tests__/auth-client';
import { appWith, silentLogger, testEnv } from '../../../__tests__/helpers';
import { createBackgroundTasks } from '../../../lib/background';
import { POLICIES } from '../../../lib/rate-limit/policies';
import { hashToken } from '../../../lib/tokens';

const PASSWORD = 'violet-teapot-orbit-42';
const NEW_PASSWORD = 'amber-lantern-quartz-77';
const EMAIL = 'jane@example.com';
const env = testEnv({ WEB_PUBLIC_URL: 'http://localhost:5173' });

let prisma: PrismaClient;
let redis: Redis;
let emailQueue: Queue;
const background = createBackgroundTasks(silentLogger);
const app = () => appWith({ env, prisma, redis, emailQueue, background });

beforeAll(() => {
  prisma = createPrismaClient({ url: inject('databaseUrl') });
  redis = new Redis(inject('redisUrl'), { maxRetriesPerRequest: null });
  emailQueue = createQueue(QueueName.EMAIL, redis);
});

afterAll(async () => {
  await emailQueue.close();
  await prisma.$disconnect();
  await redis.quit();
});

beforeEach(async () => {
  await background.idle(); // no forgot-password work from the previous test may leak in
  await truncateAll(prisma);
  await flushTestRedis(redis);
});

async function queuedEmails(kind?: SendAuthEmailPayload['kind']) {
  const jobs = await emailQueue.getJobs(['waiting', 'delayed', 'prioritized']);
  return [...jobs]
    .sort((a, b) => a.timestamp - b.timestamp)
    .map((job) => job.data as SendAuthEmailPayload)
    .filter((payload) => kind === undefined || payload.kind === kind);
}

/** The token from the most recent emailed link, as if the user clicked it. */
async function tokenFromEmail(kind: SendAuthEmailPayload['kind']): Promise<string> {
  const [payload] = (await queuedEmails(kind)).slice(-1);
  const link = new URL(payload?.data.link ?? 'http://missing');
  return link.searchParams.get('token') ?? '';
}

const signup = async () => {
  const client = await authClient(app());
  await client.post('/api/v1/auth/signup', {
    email: EMAIL,
    password: PASSWORD,
    name: 'Jane',
    username: 'jane',
    timeZone: 'UTC',
  });
  return client;
};

describe('email verification', () => {
  it('signup queues a verify-email whose link points at the web app', async () => {
    await signup();

    const [email] = await queuedEmails('verify-email');
    expect(email?.to).toBe(EMAIL);
    expect(email?.data.link).toMatch(/^http:\/\/localhost:5173\/auth\/verify\?token=[\w-]{43}$/);
  });

  it('verifies with the emailed token, then refuses the same token', async () => {
    const client = await signup();
    const token = await tokenFromEmail('verify-email');

    const first = await client.post('/api/v1/auth/verify-email', { token });
    const second = await client.post('/api/v1/auth/verify-email', { token });

    expect(first.status).toBe(200);
    expect(first.body.data.me.emailVerified).toBe(true);
    expect(second.status).toBe(400);
    expect(second.body.error.code).toBe('TOKEN_INVALID');
  });

  it('works without a session (link opened on another device)', async () => {
    await signup();
    const token = await tokenFromEmail('verify-email');
    const other = await authClient(app(), '203.0.113.99');

    expect((await other.post('/api/v1/auth/verify-email', { token })).status).toBe(200);
  });

  it.each(['', 'not-a-token', 'x'.repeat(43)])(
    'rejects token %j with TOKEN_INVALID',
    async (token) => {
      const client = await signup();

      const res = await client.post('/api/v1/auth/verify-email', { token });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toMatch(/TOKEN_INVALID|VALIDATION_FAILED/);
    },
  );

  it('resend issues a fresh token and invalidates the old one', async () => {
    const client = await signup();
    const oldToken = await tokenFromEmail('verify-email');

    const res = await client.post('/api/v1/auth/verify-email/resend');
    // Queue order is by millisecond timestamp and can tie; pick the token that is not the old one.
    const newToken =
      (await queuedEmails('verify-email'))
        .map((email) => new URL(email.data.link ?? 'http://x').searchParams.get('token') ?? '')
        .find((token) => token !== oldToken) ?? '';

    expect(res.status).toBe(202);
    expect(newToken).not.toBe(oldToken);
    expect((await client.post('/api/v1/auth/verify-email', { token: oldToken })).status).toBe(400);
    expect((await client.post('/api/v1/auth/verify-email', { token: newToken })).status).toBe(200);
  });

  it('resend is a 202 no-op once verified', async () => {
    const client = await signup();
    await client.post('/api/v1/auth/verify-email', { token: await tokenFromEmail('verify-email') });
    const before = (await queuedEmails('verify-email')).length;

    expect((await client.post('/api/v1/auth/verify-email/resend')).status).toBe(202);
    expect(await queuedEmails('verify-email')).toHaveLength(before);
  });

  it('resend needs a session and is limited to 3 per hour', async () => {
    const anonymous = await authClient(app());
    expect((await anonymous.post('/api/v1/auth/verify-email/resend')).status).toBe(401);

    const client = await signup();
    for (let i = 0; i < 3; i += 1) await client.post('/api/v1/auth/verify-email/resend');
    expect((await client.post('/api/v1/auth/verify-email/resend')).status).toBe(429);
  });
});

describe('password reset', () => {
  beforeEach(async () => {
    await createOwner(prisma, { email: EMAIL, password: PASSWORD, name: 'Jane' });
  });

  const forgot = (client: Awaited<ReturnType<typeof authClient>>, email = EMAIL) =>
    client.post('/api/v1/auth/password/forgot', { email });

  it('forgot answers identically for known and unknown emails, and only emails the owner', async () => {
    const client = await authClient(app());

    const known = await forgot(client);
    const unknown = await forgot(client, 'nobody@example.com');

    expect(known.status).toBe(202);
    expect(unknown.status).toBe(202);
    expect(known.body).toEqual(unknown.body);
    await vi.waitFor(async () => {
      expect(await queuedEmails('reset-password')).toHaveLength(1);
    });
    expect((await queuedEmails('reset-password'))[0]?.to).toBe(EMAIL);
  });

  it('forgot takes about as long for an unknown email as for a known one', async () => {
    const client = await authClient(app());
    const time = async (email: string) => {
      const start = performance.now();
      await forgot(client, email);
      return performance.now() - start;
    };
    const known: number[] = [];
    const unknown: number[] = [];
    for (let i = 0; i < 3; i += 1) {
      known.push(await time(EMAIL));
      unknown.push(await time(`nobody${String(i)}@example.com`));
    }

    const median = (values: number[]) => [...values].sort((a, b) => a - b)[1] ?? 0;
    expect(Math.abs(median(known) - median(unknown))).toBeLessThan(25);
  });

  it('forgot is limited to 3 per email per hour', async () => {
    const client = await authClient(app());
    for (let i = 0; i < 3; i += 1) await forgot(client);

    expect((await forgot(client)).status).toBe(429);
  });

  it('reset: new password works, old fails, other sessions are revoked, notice queued', async () => {
    // Arrange: browser B is logged in; browser A asks for a reset
    const browserB = await authClient(app(), '198.51.100.2');
    await browserB.post('/api/v1/auth/login', { email: EMAIL, password: PASSWORD });
    const browserA = await authClient(app(), '198.51.100.1');
    await forgot(browserA);
    await vi.waitFor(async () => {
      expect(await queuedEmails('reset-password')).toHaveLength(1);
    });
    const token = await tokenFromEmail('reset-password');
    const csrfBefore = browserA.csrfToken;

    // Act
    const res = await browserA.post('/api/v1/auth/password/reset', {
      token,
      password: NEW_PASSWORD,
    });

    // Assert
    expect(res.status).toBe(200);
    expect(res.body.data.me.email).toBe(EMAIL);
    expect(String(res.headers['set-cookie'])).toMatch(/sid=[\w-]{43}/);
    expect(browserA.csrfToken).not.toBe(csrfBefore);
    expect((await browserA.get('/api/v1/auth/me')).status).toBe(200);
    expect((await browserB.get('/api/v1/auth/me')).status).toBe(401);
    await browserB.refreshCsrf(); // its token was bound to the revoked session (web client: M10)
    expect(
      (await browserB.post('/api/v1/auth/login', { email: EMAIL, password: PASSWORD })).status,
    ).toBe(401);
    expect(
      (await browserB.post('/api/v1/auth/login', { email: EMAIL, password: NEW_PASSWORD })).status,
    ).toBe(200);
    expect((await queuedEmails('password-changed'))[0]?.to).toBe(EMAIL);
  });

  it('a second forgot request does not kill the first link (no link-invalidation DoS)', async () => {
    const client = await authClient(app());
    await forgot(client);
    await vi.waitFor(async () => {
      expect(await queuedEmails('reset-password')).toHaveLength(1);
    });
    const firstToken = await tokenFromEmail('reset-password');
    await forgot(client);
    await vi.waitFor(async () => {
      expect(await queuedEmails('reset-password')).toHaveLength(2);
    });

    const res = await client.post('/api/v1/auth/password/reset', {
      token: firstToken,
      password: NEW_PASSWORD,
    });

    expect(res.status).toBe(200);
  });

  it('a successful reset invalidates every other outstanding token and verifies the email', async () => {
    const client = await authClient(app());
    await forgot(client);
    await forgot(client);
    await vi.waitFor(async () => {
      expect(await queuedEmails('reset-password')).toHaveLength(2);
    });
    const [first, second] = (await queuedEmails('reset-password')).map((email) =>
      new URL(email.data.link ?? 'http://x').searchParams.get('token'),
    );

    const res = await client.post('/api/v1/auth/password/reset', {
      token: second,
      password: NEW_PASSWORD,
    });
    const reuse = await client.post('/api/v1/auth/password/reset', {
      token: first,
      password: NEW_PASSWORD,
    });

    expect(res.body.data.me.emailVerified).toBe(true);
    expect(reuse.body.error.code).toBe('TOKEN_INVALID');
    expect(await prisma.verificationToken.count({ where: { usedAt: null } })).toBe(0);
  });

  it('limits token submissions per IP (argon2 is expensive)', async () => {
    const client = await authClient(app());
    for (let i = 0; i < POLICIES.authTokenUseIp.limit; i += 1) {
      await client.post('/api/v1/auth/password/reset', {
        token: `bad-${String(i)}`,
        password: NEW_PASSWORD,
      });
    }

    const res = await client.post('/api/v1/auth/password/reset', {
      token: 'bad',
      password: NEW_PASSWORD,
    });

    expect(res.status).toBe(429);
  });

  it('a weak password is rejected and the token stays usable', async () => {
    const client = await authClient(app());
    await forgot(client);
    await vi.waitFor(async () => {
      expect(await queuedEmails('reset-password')).toHaveLength(1);
    });
    const token = await tokenFromEmail('reset-password');

    const weak = await client.post('/api/v1/auth/password/reset', {
      token,
      password: 'qwerty123456',
    });
    const strong = await client.post('/api/v1/auth/password/reset', {
      token,
      password: NEW_PASSWORD,
    });

    expect(weak.status).toBe(400);
    expect(weak.body.error.code).toBe('VALIDATION_FAILED');
    expect(strong.status).toBe(200);
  });

  it('a verify-email token cannot reset the password', async () => {
    await truncateAll(prisma);
    const client = await signup();
    const token = await tokenFromEmail('verify-email');

    const res = await client.post('/api/v1/auth/password/reset', { token, password: NEW_PASSWORD });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('TOKEN_INVALID');
  });

  it('clears a login lockout once the password is reset', async () => {
    const client = await authClient(app());
    for (let i = 0; i < 5; i += 1) {
      await client.post('/api/v1/auth/login', { email: EMAIL, password: 'wrong-password' });
    }
    await forgot(client);
    await vi.waitFor(async () => {
      expect(await queuedEmails('reset-password')).toHaveLength(1);
    });

    await client.post('/api/v1/auth/password/reset', {
      token: await tokenFromEmail('reset-password'),
      password: NEW_PASSWORD,
    });

    expect(await redis.exists(`rl:login:email:${hashToken(EMAIL)}`)).toBe(0);
  });

  it('never stores a raw token in the database', async () => {
    const client = await authClient(app());
    await forgot(client);
    await vi.waitFor(async () => {
      expect(await queuedEmails('reset-password')).toHaveLength(1);
    });
    const token = await tokenFromEmail('reset-password');

    const [dump] = await prisma.$queryRaw<[{ dump: string }]>`
      SELECT (SELECT json_agg(t)::text FROM verification_tokens t) AS dump`;
    expect(dump.dump).not.toContain(token);
    expect(dump.dump).toContain(hashToken(token));
  });
});
