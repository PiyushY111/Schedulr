import { Redis } from 'ioredis';
import { pino } from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';
import { meSchema } from '@scheduler/shared';
import { createOwner, flushTestRedis, truncateAll } from '@scheduler/testing';

import { authClient } from '../../../__tests__/auth-client';
import { appWith, testEnv } from '../../../__tests__/helpers';
import { hashToken } from '../../../lib/tokens';

const PASSWORD = 'violet-teapot-orbit-42';
const signupBody = {
  email: 'Jane@Example.com',
  password: PASSWORD,
  name: 'Jane Doe',
  username: 'jane',
  timeZone: 'Asia/Kolkata',
};
const googleEnv = {
  GOOGLE_CLIENT_ID: 'id',
  GOOGLE_CLIENT_SECRET: 'secret',
  GOOGLE_REDIRECT_URI: 'http://localhost:3100/cb',
};

let prisma: PrismaClient;
let redis: Redis;
const app = (env = testEnv()) => appWith({ env, prisma, redis });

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
});

const sessionCookie = (res: request.Response) =>
  [res.headers['set-cookie'] ?? []].flat().find((cookie) => cookie.startsWith('sid='));

describe('GET /auth/setup-status', () => {
  it('reports whether sign-up is open and whether Google is configured, whoever exists', async () => {
    await createOwner(prisma);

    const open = await request(app(testEnv(googleEnv))).get('/api/v1/auth/setup-status');
    const closed = await request(app(testEnv({ SIGNUP_MODE: 'closed' }))).get(
      '/api/v1/auth/setup-status',
    );

    expect(open.body.data).toEqual({ signupOpen: true, googleEnabled: true });
    expect(closed.body.data).toEqual({ signupOpen: false, googleEnabled: false });
  });
});

describe('POST /auth/signup', () => {
  it('creates the owner, sets the session cookie and returns me without secrets', async () => {
    // Arrange
    const client = await authClient(app());
    const anonymousToken = client.csrfToken;

    // Act
    const res = await client.post('/api/v1/auth/signup', signupBody);

    // Assert
    expect(res.status).toBe(201);
    expect(sessionCookie(res)).toMatch(/^sid=[\w-]{43};.*HttpOnly/);
    const me = meSchema.parse(res.body.data.me);
    expect(me).toMatchObject({
      email: 'jane@example.com',
      username: 'jane',
      emailVerified: false,
      hasPassword: true,
      googleLinked: false,
      timeZone: 'Asia/Kolkata',
    });
    expect(JSON.stringify(res.body)).not.toMatch(/argon2|passwordHash|googleSub/);
    expect(client.csrfToken).not.toBe(anonymousToken); // re-issued for the new session
    expect((await client.get('/api/v1/auth/me')).status).toBe(200);
  });

  it('stores an argon2id hash, never the password', async () => {
    const client = await authClient(app());
    await client.post('/api/v1/auth/signup', signupBody);

    const user = await prisma.user.findFirstOrThrow();
    expect(user.passwordHash).toMatch(/^\$argon2id\$/);
    expect(user.passwordHash).not.toContain(PASSWORD);
  });

  it('lets a new person sign up while other accounts exist (multi-user)', async () => {
    await createOwner(prisma);
    const client = await authClient(app());

    const res = await client.post('/api/v1/auth/signup', signupBody);

    expect(res.status).toBe(201);
    expect(await prisma.user.count()).toBe(2);
  });

  it('answers 409 EMAIL_TAKEN and USERNAME_TAKEN for an existing email or username', async () => {
    await createOwner(prisma, { email: 'jane@example.com', username: 'someone' });
    await createOwner(prisma, { email: 'other@example.com', username: 'jane' });
    const client = await authClient(app());

    const email = await client.post('/api/v1/auth/signup', { ...signupBody, username: 'fresh' });
    const username = await client.post('/api/v1/auth/signup', {
      ...signupBody,
      email: 'fresh@example.com',
    });

    expect([email.body.error.code, username.body.error.code]).toEqual([
      'EMAIL_TAKEN',
      'USERNAME_TAKEN',
    ]);
    expect(sessionCookie(email)).toBeUndefined();
  });

  it('refuses sign-up with 403 SIGNUP_CLOSED when the operator closed it', async () => {
    const client = await authClient(app(testEnv({ SIGNUP_MODE: 'closed' })));

    const res = await client.post('/api/v1/auth/signup', signupBody);

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('SIGNUP_CLOSED');
    expect(await prisma.user.count()).toBe(0);
  });

  it('lets 10 different people sign up at the same time', async () => {
    const clients = await Promise.all(
      Array.from({ length: 10 }, (_, i) => authClient(app(), `198.51.100.${String(i + 1)}`)),
    );

    const results = await Promise.all(
      clients.map((client, i) =>
        client.post('/api/v1/auth/signup', {
          ...signupBody,
          email: `owner${String(i)}@example.com`,
          username: `owner${String(i)}`,
        }),
      ),
    );

    expect(results.map((res) => res.status)).toEqual(Array.from({ length: 10 }, () => 201));
    expect(await prisma.user.count()).toBe(10);
  });

  it('rejects a common password with 400 and a field reason', async () => {
    const client = await authClient(app());

    const res = await client.post('/api/v1/auth/signup', {
      ...signupBody,
      password: 'qwerty123456',
    });

    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({
      code: 'VALIDATION_FAILED',
      details: { body: { fieldErrors: { password: ['common'] } } },
    });
  });

  it.each([
    ['email', { email: 'nope' }],
    ['password', { password: 'short' }],
    ['name', { name: '' }],
    ['username', { username: 'admin' }],
    ['timeZone', { timeZone: 'Mars/Olympus' }],
  ])('rejects an invalid %s with 400 and field details', async (field, patch) => {
    const client = await authClient(app());

    const res = await client.post('/api/v1/auth/signup', { ...signupBody, ...patch });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
    expect(Object.keys(res.body.error.details.body.fieldErrors)).toEqual([field]);
  });

  it('is rate limited per IP (5 per hour)', async () => {
    await createOwner(prisma);
    const client = await authClient(app());
    for (let i = 0; i < 5; i += 1) await client.post('/api/v1/auth/signup', signupBody);

    const res = await client.post('/api/v1/auth/signup', signupBody);

    expect(res.status).toBe(429);
    expect(res.headers['retry-after']).toBeDefined();
  });

  it('requires CSRF', async () => {
    const client = await authClient(app());

    const res = await client.postWithoutCsrf('/api/v1/auth/signup', signupBody);

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('CSRF_INVALID');
  });
});

describe('POST /auth/login', () => {
  const credentials = { email: 'jane@example.com', password: PASSWORD };
  const wrong = { ...credentials, password: 'wrong-password' };

  beforeEach(async () => {
    await createOwner(prisma, { email: 'jane@example.com', password: PASSWORD });
  });

  it('logs in with a fresh session, revoking the one the browser already had', async () => {
    // Arrange: the browser already carries a session cookie
    const client = await authClient(app());
    const first = await client.post('/api/v1/auth/login', credentials);
    const firstSession = await prisma.session.findFirstOrThrow({ where: { revokedAt: null } });

    // Act
    const second = await client.post('/api/v1/auth/login', credentials);

    // Assert
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(meSchema.parse(second.body.data.me).email).toBe('jane@example.com');
    const live = await prisma.session.findMany({ where: { revokedAt: null } });
    expect(live).toHaveLength(1);
    expect(live[0]?.id).not.toBe(firstSession.id);
  });

  it('accepts the email in any case and with spaces', async () => {
    const client = await authClient(app());

    const res = await client.post('/api/v1/auth/login', {
      ...credentials,
      email: ' JANE@example.COM ',
    });

    expect(res.status).toBe(200);
  });

  it('gives identical responses for a wrong password and an unknown email', async () => {
    const client = await authClient(app());

    const wrongPassword = await client.post('/api/v1/auth/login', wrong);
    const unknownEmail = await client.post('/api/v1/auth/login', {
      ...credentials,
      email: 'who@example.com',
    });

    expect(wrongPassword.status).toBe(401);
    expect(unknownEmail.status).toBe(401);
    const strip = (body: { error: Record<string, unknown> }) => ({ ...body.error, requestId: 'x' });
    expect(strip(wrongPassword.body)).toEqual(strip(unknownEmail.body));
    expect(wrongPassword.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('locks the email after 5 failures, even for the right password, until the lock ends', async () => {
    // Arrange
    const client = await authClient(app());
    for (let i = 0; i < 5; i += 1) await client.post('/api/v1/auth/login', wrong);

    // Act
    const locked = await client.post('/api/v1/auth/login', credentials);
    await redis.del(`rl:login:email:${hashToken('jane@example.com')}`); // the 15-minute lock ends
    const afterExpiry = await client.post('/api/v1/auth/login', credentials);

    // Assert
    expect(locked.status).toBe(429);
    expect(locked.body.error.code).toBe('ACCOUNT_LOCKED');
    expect(Number(locked.headers['retry-after'])).toBeGreaterThan(0);
    expect(afterExpiry.status).toBe(200);
  });

  it('resets the failure count after a successful login', async () => {
    const client = await authClient(app());
    for (let i = 0; i < 4; i += 1) await client.post('/api/v1/auth/login', wrong);
    await client.post('/api/v1/auth/login', credentials);
    for (let i = 0; i < 4; i += 1) await client.post('/api/v1/auth/login', wrong);

    const res = await client.post('/api/v1/auth/login', credentials);

    expect(res.status).toBe(200);
  });

  it('lets at most 5 concurrent guesses through, then locks (no check-then-act race)', async () => {
    const clients = await Promise.all(
      Array.from({ length: 10 }, (_, i) => authClient(app(), `192.0.2.${String(i + 1)}`)),
    );

    const results = await Promise.all(
      clients.map((client) => client.post('/api/v1/auth/login', wrong)),
    );
    const afterwards = await clients[0]?.post('/api/v1/auth/login', credentials);

    expect(results.filter((res) => res.status === 401)).toHaveLength(5);
    expect(results.filter((res) => res.status === 429)).toHaveLength(5);
    expect(afterwards?.body.error.code).toBe('ACCOUNT_LOCKED');
  });

  it('is rate limited per IP (20 per 15 minutes)', async () => {
    const client = await authClient(app());
    for (let i = 0; i < 20; i += 1) {
      await client.post('/api/v1/auth/login', {
        email: `x${String(i)}@example.com`,
        password: 'p',
      });
    }

    const res = await client.post('/api/v1/auth/login', credentials);

    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('RATE_LIMITED');
  });

  it('rehashes a password stored with outdated parameters', async () => {
    const client = await authClient(app(testEnv({ ARGON2_MEMORY_KIB: '2048' })));

    expect((await client.post('/api/v1/auth/login', credentials)).status).toBe(200);

    const user = await prisma.user.findFirstOrThrow();
    expect(user.passwordHash).toContain('m=2048');
  });

  it('refuses password login for a Google-only owner', async () => {
    await truncateAll(prisma);
    await createOwner(prisma, { email: 'jane@example.com', password: null, googleSub: 'g-1' });
    const client = await authClient(app());

    const res = await client.post('/api/v1/auth/login', credentials);

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('requires CSRF', async () => {
    const client = await authClient(app());

    const res = await client.postWithoutCsrf('/api/v1/auth/login', credentials);

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('CSRF_INVALID');
  });

  it('logs auth events without the password or the raw email', async () => {
    const lines: string[] = [];
    const logger = pino({ level: 'info' }, { write: (line: string) => lines.push(line) });
    const client = await authClient(appWith({ env: testEnv(), prisma, redis, logger }));

    await client.post('/api/v1/auth/login', wrong);
    await client.post('/api/v1/auth/login', credentials);

    const output = lines.join('\n');
    expect(output).toContain('auth.login_failed');
    expect(output).toContain('auth.login');
    expect(output).not.toContain('wrong-password');
    expect(output).not.toContain(PASSWORD);
    expect(output).not.toContain('jane@example.com');
  });
});

describe('auth responses', () => {
  it.each(['/api/v1/auth/setup-status', '/api/v1/auth/me', '/api/v1/auth/csrf'])(
    '%s is never cached',
    async (path) => {
      const res = await request(app()).get(path);

      expect(res.headers['cache-control']).toBe('no-store');
    },
  );
});

describe('POST /auth/logout and GET /auth/me', () => {
  it('logs out: cookie cleared, me → 401, and a second logout is still 204', async () => {
    // Arrange
    await createOwner(prisma, { email: 'jane@example.com', password: PASSWORD });
    const client = await authClient(app());
    await client.post('/api/v1/auth/login', { email: 'jane@example.com', password: PASSWORD });
    expect((await client.get('/api/v1/auth/me')).status).toBe(200);

    // Act
    const first = await client.post('/api/v1/auth/logout');
    const me = await client.get('/api/v1/auth/me');
    const second = await client.post('/api/v1/auth/logout');

    // Assert
    expect(first.status).toBe(204);
    expect(String(first.headers['set-cookie'])).toContain('sid=;');
    expect(me.status).toBe(401);
    expect(second.status).toBe(204);
    expect(await prisma.session.count({ where: { revokedAt: null } })).toBe(0);
  });

  it('me is 401 anonymously', async () => {
    const res = await request(app()).get('/api/v1/auth/me');

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('me is 401 when the user behind a live session no longer exists', async () => {
    const client = await authClient(app());
    await client.post('/api/v1/auth/signup', signupBody);
    await truncateAll(prisma);

    expect((await client.get('/api/v1/auth/me')).status).toBe(401);
  });
});
