import type { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';
import { createQueue, QueueName } from '@scheduler/jobs';
import type { SendAuthEmailPayload } from '@scheduler/jobs';
import { createOwner, flushTestRedis, truncateAll } from '@scheduler/testing';

import { authClient } from '../../../__tests__/auth-client';
import type { AuthClient } from '../../../__tests__/auth-client';
import { appWith, testEnv } from '../../../__tests__/helpers';
import { hashToken } from '../../../lib/tokens';

const EMAIL = 'jane@example.com';
const PASSWORD = 'violet-teapot-orbit-42';
const NEW_PASSWORD = 'amber-lantern-quartz-77';

let prisma: PrismaClient;
let redis: Redis;
let emailQueue: Queue;
const app = () => appWith({ env: testEnv(), prisma, redis, emailQueue });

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
  await truncateAll(prisma);
  await flushTestRedis(redis);
});

async function emails(kind: SendAuthEmailPayload['kind']) {
  const jobs = await emailQueue.getJobs(['waiting', 'delayed', 'prioritized']);
  return [...jobs]
    .sort((a, b) => a.timestamp - b.timestamp)
    .map((job) => job.data as SendAuthEmailPayload)
    .filter((payload) => payload.kind === kind);
}

/** A browser signed in as the owner (password login). */
async function browser(ip: string, password = PASSWORD): Promise<AuthClient> {
  const client = await authClient(app(), ip);
  const res = await client.post('/api/v1/auth/login', { email: EMAIL, password });
  expect(res.status).toBe(200);
  return client;
}

describe('sessions', () => {
  beforeEach(async () => {
    await createOwner(prisma, { email: EMAIL, password: PASSWORD });
  });

  it('lists live sessions, marks the current one, and hides revoked ones', async () => {
    const a = await browser('198.51.100.1');
    const b = await browser('198.51.100.2');
    const c = await browser('198.51.100.3');
    await c.post('/api/v1/auth/logout');

    const res = await a.get('/api/v1/me/sessions');

    expect(res.status).toBe(200);
    const sessions = res.body.data as { id: string; current: boolean; ipPrefix: string }[];
    expect(sessions).toHaveLength(2);
    expect(sessions.filter((session) => session.current)).toHaveLength(1);
    expect(sessions.map((session) => session.ipPrefix).sort()).toEqual([
      '198.51.100.0/24',
      '198.51.100.0/24',
    ]);
    expect(Object.keys(sessions[0] ?? {}).sort()).toEqual(
      ['createdAt', 'current', 'id', 'ipPrefix', 'lastSeenAt', 'userAgent'].sort(),
    );
    expect((await b.get('/api/v1/auth/me')).status).toBe(200);
  });

  it('revokes another of my sessions; that browser is logged out on its next request', async () => {
    const a = await browser('198.51.100.1');
    const b = await browser('198.51.100.2');
    const list = (await a.get('/api/v1/me/sessions')).body.data as {
      id: string;
      current: boolean;
    }[];
    const other = list.find((session) => !session.current);

    const res = await a.delete(`/api/v1/me/sessions/${other?.id ?? ''}`);

    expect(res.status).toBe(204);
    expect((await b.get('/api/v1/auth/me')).status).toBe(401);
    expect((await a.get('/api/v1/auth/me')).status).toBe(200);
  });

  it('refuses to revoke the current session (use logout) with 400', async () => {
    const a = await browser('198.51.100.1');
    const [current] = (await a.get('/api/v1/me/sessions')).body.data as { id: string }[];

    expect((await a.delete(`/api/v1/me/sessions/${current?.id ?? ''}`)).status).toBe(400);
  });

  it.each(['00000000-0000-4000-8000-000000000000', 'not-a-uuid'])(
    'answers 404 for an unknown session id %s',
    async (id) => {
      const a = await browser('198.51.100.1');

      expect((await a.delete(`/api/v1/me/sessions/${id}`)).status).toBe(404);
    },
  );

  it('revoke-others logs out every other browser and reports how many', async () => {
    const a = await browser('198.51.100.1');
    const b = await browser('198.51.100.2');
    const c = await browser('198.51.100.3');

    const res = await a.post('/api/v1/me/sessions/revoke-others');

    expect(res.body.data).toEqual({ revoked: 2 });
    expect((await b.get('/api/v1/auth/me')).status).toBe(401);
    expect((await c.get('/api/v1/auth/me')).status).toBe(401);
    expect((await a.get('/api/v1/auth/me')).status).toBe(200);
  });
});

describe('change password', () => {
  beforeEach(async () => {
    await createOwner(prisma, { email: EMAIL, password: PASSWORD });
  });

  it('rejects a wrong current password with 400 INVALID_CREDENTIALS', async () => {
    const a = await browser('198.51.100.1');

    const res = await a.post('/api/v1/me/password', {
      currentPassword: 'wrong-password',
      newPassword: NEW_PASSWORD,
    });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('requires the current password when one exists', async () => {
    const a = await browser('198.51.100.1');

    const res = await a.post('/api/v1/me/password', { newPassword: NEW_PASSWORD });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('counts wrong current passwords towards the login lockout', async () => {
    const a = await browser('198.51.100.1');
    for (let i = 0; i < 5; i += 1) {
      await a.post('/api/v1/me/password', {
        currentPassword: 'wrong-password',
        newPassword: NEW_PASSWORD,
      });
    }

    const res = await a.post('/api/v1/me/password', {
      currentPassword: PASSWORD,
      newPassword: NEW_PASSWORD,
    });

    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('ACCOUNT_LOCKED');
  });

  it('rejects a common new password', async () => {
    const a = await browser('198.51.100.1');

    const res = await a.post('/api/v1/me/password', {
      currentPassword: PASSWORD,
      newPassword: 'qwerty123456',
    });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
  });

  it('changes it: other browsers logged out, this one stays, new password works, notice queued', async () => {
    const a = await browser('198.51.100.1');
    const b = await browser('198.51.100.2');

    const res = await a.post('/api/v1/me/password', {
      currentPassword: PASSWORD,
      newPassword: NEW_PASSWORD,
    });

    expect(res.status).toBe(204);
    expect((await a.get('/api/v1/auth/me')).status).toBe(200);
    expect((await b.get('/api/v1/auth/me')).status).toBe(401);
    await b.refreshCsrf();
    expect((await b.post('/api/v1/auth/login', { email: EMAIL, password: PASSWORD })).status).toBe(
      401,
    );
    expect(
      (await b.post('/api/v1/auth/login', { email: EMAIL, password: NEW_PASSWORD })).status,
    ).toBe(200);
    expect((await emails('password-changed'))[0]?.to).toBe(EMAIL);
    const user = await prisma.user.findFirstOrThrow();
    expect(user.passwordChangedAt).toBeInstanceOf(Date);
  });

  it('voids outstanding reset links', async () => {
    const a = await browser('198.51.100.1');
    const [owner] = await prisma.user.findMany();
    await prisma.verificationToken.create({
      data: {
        userId: owner?.id ?? '',
        purpose: 'PASSWORD_RESET',
        tokenHash: hashToken('reset-token'),
        expiresAt: new Date(Date.now() + 600_000),
      },
    });

    await a.post('/api/v1/me/password', { currentPassword: PASSWORD, newPassword: NEW_PASSWORD });

    expect(await prisma.verificationToken.count({ where: { usedAt: null } })).toBe(0);
  });
});

describe('Google-only owner', () => {
  it('sets a first password without a current one', async () => {
    // A signed-in owner who has no password (as after Google signup).
    await createOwner(prisma, { email: EMAIL, password: PASSWORD, googleSub: 'g-1' });
    const client = await browser('198.51.100.1');
    await prisma.user.updateMany({ data: { passwordHash: null } });

    const res = await client.post('/api/v1/me/password', { newPassword: NEW_PASSWORD });
    const me = await client.get('/api/v1/auth/me');

    expect(res.status).toBe(204);
    expect(me.body.data.me.hasPassword).toBe(true);
  });
});

describe('change email', () => {
  beforeEach(async () => {
    await createOwner(prisma, { email: EMAIL, password: PASSWORD, name: 'Jane' });
  });

  const tokenFrom = async () => {
    const [latest] = (await emails('email-change')).slice(-1);
    return new URL(latest?.data.link ?? 'http://x').searchParams.get('token') ?? '';
  };

  it('needs the current password', async () => {
    const a = await browser('198.51.100.1');

    const res = await a.post('/api/v1/me/email', {
      newEmail: 'new@example.com',
      currentPassword: 'wrong',
    });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('refuses the address it already has', async () => {
    const a = await browser('198.51.100.1');

    const res = await a.post('/api/v1/me/email', {
      newEmail: ' JANE@example.com',
      currentPassword: PASSWORD,
    });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('EMAIL_TAKEN');
  });

  it('sends the link to the new address, confirms, swaps, and notifies the old address', async () => {
    const a = await browser('198.51.100.1');

    const requested = await a.post('/api/v1/me/email', {
      newEmail: 'New@Example.com',
      currentPassword: PASSWORD,
    });
    const [sent] = await emails('email-change');
    const confirmed = await a.post('/api/v1/me/email/confirm', { token: await tokenFrom() });

    expect(requested.status).toBe(202);
    expect(sent?.to).toBe('new@example.com');
    expect(sent?.data.link).toMatch(/\/app\/settings\/confirm-email\?token=[\w-]{43}$/);
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.data.me).toMatchObject({ email: 'new@example.com', emailVerified: true });
    const [notice] = await emails('email-changed-notice');
    expect(notice).toMatchObject({ to: EMAIL, data: { newEmail: 'new@example.com' } });
    expect((await a.post('/api/v1/me/email/confirm', { token: await tokenFrom() })).status).toBe(
      400,
    );
  });

  it('voids every other live token once the email changes', async () => {
    const a = await browser('198.51.100.1');
    await a.post('/api/v1/auth/verify-email/resend');
    await a.post('/api/v1/me/email', { newEmail: 'new@example.com', currentPassword: PASSWORD });

    await a.post('/api/v1/me/email/confirm', { token: await tokenFrom() });

    expect(await prisma.verificationToken.count({ where: { usedAt: null } })).toBe(0);
  });

  it('rejects a token of another purpose', async () => {
    const a = await browser('198.51.100.1');
    // Only an unverified account gets a verification email (factories create verified ones).
    await prisma.user.updateMany({ data: { emailVerifiedAt: null } });
    await a.post('/api/v1/auth/verify-email/resend');
    const [verify] = await emails('verify-email');
    const token = new URL(verify?.data.link ?? 'http://x').searchParams.get('token') ?? '';

    const res = await a.post('/api/v1/me/email/confirm', { token });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('TOKEN_INVALID');
  });
});

describe('guard', () => {
  it.each([
    ['GET', '/api/v1/me/sessions'],
    ['POST', '/api/v1/me/password'],
    ['POST', '/api/v1/me/email'],
  ])('%s %s is 401 anonymously', async (method, path) => {
    const client = await authClient(app());

    const res =
      method === 'GET'
        ? await client.get(path)
        : await client.post(path, { newPassword: NEW_PASSWORD });

    expect(res.status).toBe(401);
  });
});
