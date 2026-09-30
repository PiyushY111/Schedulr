import { Writable } from 'node:stream';

import { Redis } from 'ioredis';
import { setupServer } from 'msw/node';
import { pino } from 'pino';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  inject,
  vi,
} from 'vitest';

import { availabilityVersionKey } from '@scheduler/cache';
import { createPrismaClient } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';
import { createGoogleOAuthClient, tokenAad } from '@scheduler/integrations';
import { createGoogleOAuthMock } from '@scheduler/integrations/testing';
import type { GoogleOAuthMock } from '@scheduler/integrations/testing';
import { createTokenCipher, parseKeyring } from '@scheduler/shared/crypto';
import { createOwner, flushTestRedis, truncateAll } from '@scheduler/testing';

import { authClient } from '../../../__tests__/auth-client';
import type { AuthClient } from '../../../__tests__/auth-client';
import { appWith, testEnv } from '../../../__tests__/helpers';
import { fixedClock } from '../../../lib/clock';
import { calendarOAuthStateKey } from '../oauth-state.store';

const EMAIL = 'jane@example.com';
const PASSWORD = 'violet-teapot-orbit-42';
const NOW = Date.UTC(2026, 9, 5, 9);
const CLIENT_ID = 'calendar-client.apps.googleusercontent.com';
const REDIRECT = 'http://localhost:3000/api/v1/integrations/google/callback';
const WEB = 'http://localhost:5173';
const KEYS = '1:MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=';

const server = setupServer();
let prisma: PrismaClient;
let redis: Redis;
let mock: GoogleOAuthMock;
let ownerId: string;
const cipher = createTokenCipher(parseKeyring(KEYS, 1));
const logLines: string[] = [];
const logger = pino(
  { level: 'debug' },
  new Writable({
    write(chunk: Buffer, _encoding, done) {
      logLines.push(chunk.toString());
      done();
    },
  }),
);
const syncQueue = { name: 'calendar-sync' as const, add: vi.fn(() => Promise.resolve(undefined)) };

function app() {
  const calendarOAuth = createGoogleOAuthClient({
    clientId: CLIENT_ID,
    clientSecret: 'calendar-secret',
    redirectUri: REDIRECT,
    now: () => NOW,
    jwks: mock.jwks,
  });
  return appWith({
    env: testEnv(),
    prisma,
    redis,
    logger,
    clock: fixedClock(NOW),
    tokenCipher: cipher,
    calendarOAuth,
    calendarSyncQueue: syncQueue,
  });
}

beforeAll(async () => {
  prisma = createPrismaClient({ url: inject('databaseUrl') });
  redis = new Redis(inject('redisUrl'));
  mock = await createGoogleOAuthMock({ clientId: CLIENT_ID, now: () => NOW });
  // Supertest talks to the local app: only Google is mocked.
  server.listen({ onUnhandledRequest: 'bypass' });
});

afterAll(async () => {
  server.close();
  await prisma.$disconnect();
  await redis.quit();
});

beforeEach(async () => {
  await truncateAll(prisma);
  await flushTestRedis(redis);
  server.use(...mock.handlers);
  mock.state.grantedScopes = [
    'openid',
    'email',
    'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
    'https://www.googleapis.com/auth/calendar.events',
    'https://www.googleapis.com/auth/calendar.freebusy',
  ];
  mock.state.revoked.length = 0;
  syncQueue.add.mockClear();
  ({
    user: { id: ownerId },
  } = await createOwner(prisma, { email: EMAIL, password: PASSWORD }));
});

afterEach(() => {
  server.resetHandlers();
});

async function owner(): Promise<AuthClient> {
  const client = await authClient(app());
  await client.post('/api/v1/auth/login', { email: EMAIL, password: PASSWORD });
  return client;
}

async function connect(client: AuthClient) {
  const res = await client.post('/api/v1/integrations/google/connect');
  return new URL(String(res.body.data.authorizeUrl));
}

const callback = (client: AuthClient, query: Record<string, string>) =>
  client.agent.get(`/api/v1/integrations/google/callback?${new URLSearchParams(query).toString()}`);

const redirected = (res: { status: number; headers: Record<string, string> }) => {
  expect(res.status).toBe(303);
  const url = new URL(res.headers.location ?? '');
  expect(`${url.origin}${url.pathname}`).toBe(`${WEB}/app/integrations`);
  return Object.fromEntries(url.searchParams);
};

describe('POST /integrations/google/connect', () => {
  it('needs a session and a CSRF token', async () => {
    const anonymous = await authClient(app());
    expect((await anonymous.post('/api/v1/integrations/google/connect')).status).toBe(401);

    const client = await owner();
    expect((await client.postWithoutCsrf('/api/v1/integrations/google/connect')).status).toBe(403);
  });

  it('returns a Google URL with PKCE S256 and stores the verifier for 10 minutes', async () => {
    const url = await connect(await owner());
    const params = Object.fromEntries(url.searchParams);
    const stored = JSON.parse(
      (await redis.get(calendarOAuthStateKey(params.state ?? ''))) ?? '{}',
    ) as { codeVerifier: string; userId: string };
    const { challengeS256 } = await import('@scheduler/integrations');

    expect(`${url.origin}${url.pathname}`).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(params).toMatchObject({
      client_id: CLIENT_ID,
      redirect_uri: REDIRECT,
      access_type: 'offline',
      prompt: 'consent',
      code_challenge_method: 'S256',
    });
    expect(params.code_challenge).toBe(challengeS256(stored.codeVerifier));
    expect(stored.userId).toBe(ownerId);
    expect(await redis.ttl(calendarOAuthStateKey(params.state ?? ''))).toBeGreaterThan(590);
  });
});

describe('GET /integrations/google/callback', () => {
  it('stores the connection with encrypted tokens and queues the calendar-list sync', async () => {
    const client = await owner();
    const state = (await connect(client)).searchParams.get('state') ?? '';

    const query = redirected(await callback(client, { code: 'good', state }));

    expect(query).toEqual({ connected: 'google' });
    const row = await prisma.calendarConnection.findFirstOrThrow();
    expect(row).toMatchObject({
      userId: ownerId,
      providerAccountId: 'google-sub-1',
      email: 'jane@gmail.com',
      status: 'ACTIVE',
    });
    expect(row.encryptedAccessToken.startsWith('v1.')).toBe(true);
    expect(row.encryptedRefreshToken.startsWith('v1.')).toBe(true);
    expect(cipher.decrypt(row.encryptedRefreshToken, tokenAad(row.id, 'refresh'))).toMatch(
      /^1\/\//,
    );
    expect(() => cipher.decrypt(row.encryptedRefreshToken, tokenAad(row.id, 'access'))).toThrow();
    expect(row.accessTokenExpiresAt.getTime()).toBe(NOW + 3_600_000);
    expect(syncQueue.add).toHaveBeenCalledWith(
      'sync-calendar-list',
      { connectionId: row.id },
      expect.objectContaining({ jobId: expect.stringMatching(/^scl_/) }),
    );
  });

  it('refuses an unknown or reused state', async () => {
    const client = await owner();
    const state = (await connect(client)).searchParams.get('state') ?? '';

    expect(redirected(await callback(client, { code: 'good', state: 'nope' }))).toEqual({
      error: 'invalid_state',
    });
    redirected(await callback(client, { code: 'good', state }));
    expect(redirected(await callback(client, { code: 'good', state }))).toEqual({
      error: 'invalid_state',
    });
  });

  it('refuses a callback in a browser without the owner session', async () => {
    const state = (await connect(await owner())).searchParams.get('state') ?? '';
    const stranger = await authClient(app());

    expect(redirected(await callback(stranger, { code: 'good', state }))).toEqual({
      error: 'session_mismatch',
    });
    expect(await prisma.calendarConnection.count()).toBe(0);
  });

  it('stores nothing when the owner said no at Google', async () => {
    const client = await owner();
    const state = (await connect(client)).searchParams.get('state') ?? '';

    expect(redirected(await callback(client, { error: 'access_denied', state }))).toEqual({
      error: 'access_denied',
    });
    expect(await prisma.calendarConnection.count()).toBe(0);
  });

  it('passes on other Google errors as provider_error, not as a refusal', async () => {
    const client = await owner();
    const state = (await connect(client)).searchParams.get('state') ?? '';

    expect(redirected(await callback(client, { error: 'temporarily_unavailable', state }))).toEqual(
      { error: 'provider_error' },
    );
  });

  it('redirects with not_configured when Google Calendar is not set up here', async () => {
    const unconfigured = await authClient(appWith({ env: testEnv(), prisma, redis }));
    await unconfigured.post('/api/v1/auth/login', { email: EMAIL, password: PASSWORD });

    expect(redirected(await callback(unconfigured, { code: 'c', state: 's' }))).toEqual({
      error: 'not_configured',
    });
  });

  it('refuses a grant without every calendar scope', async () => {
    mock.state.grantedScopes = [
      'openid',
      'email',
      'https://www.googleapis.com/auth/calendar.freebusy',
    ];
    const client = await owner();
    const state = (await connect(client)).searchParams.get('state') ?? '';

    expect(redirected(await callback(client, { code: 'good', state }))).toEqual({
      error: 'missing_scopes',
    });
    expect(await prisma.calendarConnection.count()).toBe(0);
  });

  it('reports a failed code exchange', async () => {
    const client = await owner();
    const state = (await connect(client)).searchParams.get('state') ?? '';

    expect(redirected(await callback(client, { code: 'bad-code', state }))).toEqual({
      error: 'exchange_failed',
    });
  });

  it('reconnects into the same row: ACTIVE again, new tokens', async () => {
    const client = await owner();
    redirected(
      await callback(client, {
        code: 'good',
        state: (await connect(client)).searchParams.get('state') ?? '',
      }),
    );
    const first = await prisma.calendarConnection.findFirstOrThrow();
    await prisma.calendarConnection.update({
      where: { id: first.id },
      data: { status: 'NEEDS_RECONNECT', lastError: 'invalid_grant', lastErrorAt: new Date(NOW) },
    });

    redirected(
      await callback(client, {
        code: 'good',
        state: (await connect(client)).searchParams.get('state') ?? '',
      }),
    );

    const second = await prisma.calendarConnection.findFirstOrThrow();
    expect(await prisma.calendarConnection.count()).toBe(1);
    expect(second).toMatchObject({
      id: first.id,
      status: 'ACTIVE',
      lastError: null,
      lastErrorAt: null,
    });
    expect(second.encryptedAccessToken).not.toBe(first.encryptedAccessToken);
  });

  it('never logs a token, code or verifier', async () => {
    logLines.length = 0;
    const client = await owner();
    redirected(
      await callback(client, {
        code: 'good',
        state: (await connect(client)).searchParams.get('state') ?? '',
      }),
    );

    const logs = logLines.join('\n');
    expect(logs).not.toMatch(/ya29\.|1\/\/refresh|code=good|code_verifier/);
  });
});

describe('connections', () => {
  it('lists the connection, and disconnect revokes, deletes and bumps availability', async () => {
    const client = await owner();
    redirected(
      await callback(client, {
        code: 'good',
        state: (await connect(client)).searchParams.get('state') ?? '',
      }),
    );
    const row = await prisma.calendarConnection.findFirstOrThrow();
    await prisma.calendar.create({
      data: {
        connectionId: row.id,
        userId: ownerId,
        externalId: 'jane@gmail.com',
        name: 'Jane',
        timeZone: 'UTC',
        accessRole: 'owner',
        isPrimary: true,
        isDestination: true,
        checkConflicts: true,
      },
    });

    const overview = await client.get('/api/v1/integrations');
    expect(overview.body.data).toMatchObject({
      available: true,
      meetReady: true,
      connections: [
        {
          id: row.id,
          email: 'jane@gmail.com',
          status: 'ACTIVE',
          calendars: [{ name: 'Jane', writable: true, isDestination: true }],
        },
      ],
      settings: { googleSendsInvites: false },
    });

    const res = await client.delete(`/api/v1/integrations/connections/${row.id}`);

    expect(res.status).toBe(204);
    expect(mock.state.revoked).toEqual([
      cipher.decrypt(row.encryptedRefreshToken, tokenAad(row.id, 'refresh')),
    ]);
    expect(await prisma.calendar.count()).toBe(0);
    expect(await redis.get(availabilityVersionKey(ownerId))).toBe('1');
    expect((await client.delete(`/api/v1/integrations/connections/${row.id}`)).status).toBe(404);
  });
});
