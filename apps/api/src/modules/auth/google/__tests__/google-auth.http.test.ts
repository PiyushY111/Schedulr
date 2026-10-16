import { Redis } from 'ioredis';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';
import { createGoogleIdentityClient } from '@scheduler/integrations';
import { createOwner, flushTestRedis, truncateAll } from '@scheduler/testing';
import { startFakeOidcIssuer } from '@scheduler/testing/oidc';
import type { FakeIdTokenClaims, FakeOidcIssuer } from '@scheduler/testing/oidc';

import { authClient } from '../../../../__tests__/auth-client';
import type { AuthClient } from '../../../../__tests__/auth-client';
import { appWith, testEnv } from '../../../../__tests__/helpers';
import { REDACT_PATHS } from '../../../../lib/logger';

const WEB = 'http://localhost:5173';
const REDIRECT_URI = 'http://localhost:3100/api/v1/auth/google/callback';
const PASSWORD = 'violet-teapot-orbit-42';

let prisma: PrismaClient;
let redis: Redis;
let idp: FakeOidcIssuer;
let app: (overrides?: Record<string, string>) => ReturnType<typeof appWith>;

beforeAll(async () => {
  prisma = createPrismaClient({ url: inject('databaseUrl') });
  redis = new Redis(inject('redisUrl'));
  idp = await startFakeOidcIssuer();
  const settings = {
    WEB_PUBLIC_URL: WEB,
    GOOGLE_CLIENT_ID: idp.clientId,
    GOOGLE_CLIENT_SECRET: idp.clientSecret,
    GOOGLE_REDIRECT_URI: REDIRECT_URI,
  };
  const googleIdentity = createGoogleIdentityClient({
    clientId: idp.clientId,
    clientSecret: idp.clientSecret,
    redirectUri: REDIRECT_URI,
    issuer: idp.issuer,
    allowInsecureIssuer: true,
  });
  app = (overrides = {}) =>
    appWith({ env: testEnv({ ...settings, ...overrides }), prisma, redis, googleIdentity });
});

afterAll(async () => {
  await idp.stop();
  await prisma.$disconnect();
  await redis.quit();
});

beforeEach(async () => {
  await truncateAll(prisma);
  await flushTestRedis(redis);
});

interface FlowOptions {
  intent?: 'login' | 'signup' | 'link';
  next?: string;
  tz?: string;
  claims?: Partial<FakeIdTokenClaims>;
  /** Tamper with the callback query before the browser follows it. */
  callbackQuery?: (query: { code: string; state: string }) => Record<string, string>;
}

/** start → (consent at the fake Google) → callback, in one browser; returns both responses. */
async function googleFlow(client: AuthClient, options: FlowOptions = {}) {
  const { intent = 'login', next, tz, claims, callbackQuery = (query) => query } = options;
  const params = new URLSearchParams({ intent, ...(next ? { next } : {}), ...(tz ? { tz } : {}) });
  const start = await client.agent.get(`/api/v1/auth/google/start?${params.toString()}`);
  const googleUrl = String(start.headers.location);
  const approved = idp.approve(googleUrl, claims);
  const callback = await client.agent
    .get('/api/v1/auth/google/callback')
    .query(callbackQuery(approved));
  return { start, googleUrl, callback, location: String(callback.headers.location) };
}

const signupOwner = async () =>
  createOwner(prisma, { email: 'jane@example.com', password: PASSWORD });

describe('GET /auth/google/start', () => {
  it('redirects to Google with PKCE S256, state and nonce, and stores the state', async () => {
    const client = await authClient(app());

    const { start, googleUrl } = await googleFlow(client, { intent: 'signup' });

    expect(start.status).toBe(302);
    const url = new URL(googleUrl);
    expect(url.origin).toBe(idp.issuer);
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('scope')).toBe('openid email profile');
    const state = url.searchParams.get('state') ?? '';
    expect(state).not.toBe('');
    expect(url.searchParams.get('nonce')).not.toBe('');
    expect(String(start.headers['set-cookie'])).toMatch(
      /oauth_state=[^;]+;.*Path=\/api\/v1\/auth\/google;.*HttpOnly;.*SameSite=Lax/,
    );
    expect(start.headers['cache-control']).toBe('no-store');
  });

  it('keeps the state server-side for 10 minutes, keyed by state', async () => {
    const client = await authClient(app());
    const start = await client.agent.get('/api/v1/auth/google/start?intent=signup');
    const state = new URL(String(start.headers.location)).searchParams.get('state') ?? '';

    const ttl = await redis.ttl(`oauth:${state}`);

    expect(ttl).toBeGreaterThan(590);
    expect(ttl).toBeLessThanOrEqual(600);
  });

  it('refuses the link intent without an owner session (401)', async () => {
    const res = await request(app()).get('/api/v1/auth/google/start?intent=link');

    expect(res.status).toBe(401);
  });

  it('rejects an unknown intent with 400', async () => {
    await request(app()).get('/api/v1/auth/google/start?intent=admin').expect(400);
  });

  it('is 404 when Google is not configured', async () => {
    const res = await request(appWith({ env: testEnv(), prisma, redis })).get(
      '/api/v1/auth/google/start?intent=login',
    );

    expect(res.status).toBe(404);
  });
});

describe('GET /auth/google/callback: state', () => {
  it('rejects an unknown state', async () => {
    const client = await authClient(app());

    const { location } = await googleFlow(client, {
      callbackQuery: ({ code }) => ({ code, state: 'forged-state' }),
    });

    expect(location).toBe(`${WEB}/auth/login?error=oauth_state`);
  });

  it('rejects a reused state (single use)', async () => {
    const client = await authClient(app());
    await signupOwner();
    const first = await googleFlow(client, { intent: 'signup' });
    const state = new URL(first.googleUrl).searchParams.get('state') ?? '';

    const replay = await client.agent
      .get('/api/v1/auth/google/callback')
      .query({ code: 'whatever', state });

    expect(String(replay.headers.location)).toBe(`${WEB}/auth/login?error=oauth_state`);
  });

  it('rejects a callback in a browser that did not start the flow (state cookie)', async () => {
    const victim = await authClient(app(), '198.51.100.7');
    const attacker = await authClient(app(), '198.51.100.8');
    const start = await attacker.agent.get('/api/v1/auth/google/start?intent=signup');
    const approved = idp.approve(String(start.headers.location));

    const res = await victim.agent.get('/api/v1/auth/google/callback').query(approved);

    expect(String(res.headers.location)).toBe(`${WEB}/auth/login?error=oauth_state`);
    expect(await prisma.user.count()).toBe(0);
  });

  it('a browser without the state cookie cannot burn the real flow', async () => {
    const owner = await authClient(app(), '198.51.100.20');
    const start = await owner.agent.get('/api/v1/auth/google/start?intent=signup');
    const approved = idp.approve(String(start.headers.location));
    const stranger = await authClient(app(), '198.51.100.21');
    await stranger.agent.get('/api/v1/auth/google/callback').query(approved);

    const res = await owner.agent.get('/api/v1/auth/google/callback').query(approved);

    expect(String(res.headers.location)).toBe(`${WEB}/app`);
  });

  it('turns a corrupt stored state into an oauth_failed redirect, not a JSON 500', async () => {
    const client = await authClient(app());
    const start = await client.agent.get('/api/v1/auth/google/start?intent=signup');
    const approved = idp.approve(String(start.headers.location));
    await redis.set(`oauth:${approved.state}`, '{not json');

    const res = await client.agent.get('/api/v1/auth/google/callback').query(approved);

    expect(res.status).toBe(303);
    expect(String(res.headers.location)).toBe(`${WEB}/auth/login?error=oauth_failed`);
  });

  it('rate limits start per IP (20 per 15 minutes)', async () => {
    const client = await authClient(app());
    for (let i = 0; i < 20; i += 1) {
      await client.agent
        .get('/api/v1/auth/google/start?intent=login')
        .set('X-Forwarded-For', '203.0.113.50');
    }

    const res = await client.agent
      .get('/api/v1/auth/google/start?intent=login')
      .set('X-Forwarded-For', '203.0.113.50');

    expect(res.status).toBe(429);
  });

  it('keeps the code and state out of the request log', async () => {
    const lines: string[] = [];
    const { pino } = await import('pino');
    const logger = pino(
      { level: 'info', redact: { paths: [...REDACT_PATHS], censor: '[redacted]' } },
      { write: (line: string) => lines.push(line) },
    );
    const env = testEnv({
      WEB_PUBLIC_URL: WEB,
      GOOGLE_CLIENT_ID: idp.clientId,
      GOOGLE_CLIENT_SECRET: idp.clientSecret,
      GOOGLE_REDIRECT_URI: REDIRECT_URI,
    });
    const googleIdentity = createGoogleIdentityClient({
      clientId: idp.clientId,
      clientSecret: idp.clientSecret,
      redirectUri: REDIRECT_URI,
      issuer: idp.issuer,
      allowInsecureIssuer: true,
    });
    const client = await authClient(appWith({ env, prisma, redis, googleIdentity, logger }));

    const { googleUrl } = await googleFlow(client, { intent: 'signup' });
    const state = new URL(googleUrl).searchParams.get('state') ?? '';

    const output = lines.join('\n');
    expect(output).toContain('/api/v1/auth/google/callback');
    expect(output).not.toContain(state);
    expect(output).not.toContain('code=');
  });

  it('reports a denied consent screen without provider details', async () => {
    const client = await authClient(app());

    const { location } = await googleFlow(client, {
      callbackQuery: ({ state }) => ({
        state,
        error: 'access_denied',
        error_description: '<b>x</b>',
      }),
    });

    expect(location).toBe(`${WEB}/auth/login?error=oauth_denied`);
  });
});

describe('GET /auth/google/callback: ID token checks', () => {
  it.each([
    ['a wrong nonce', { nonce: 'another-nonce' }, 'oauth_failed'],
    ['a wrong audience', { aud: 'someone-else' }, 'oauth_failed'],
    ['an unverified email', { email_verified: false }, 'email_unverified'],
  ])('rejects %s', async (_label, claims, error) => {
    const client = await authClient(app());

    const { location } = await googleFlow(client, { intent: 'signup', claims });

    expect(location).toBe(`${WEB}/auth/login?error=${error}`);
    expect(await prisma.user.count()).toBe(0);
  });
});

describe('signup intent', () => {
  it('creates the owner (Google-only, email verified) and signs in', async () => {
    const client = await authClient(app());

    const { location, callback } = await googleFlow(client, {
      intent: 'signup',
      tz: 'Asia/Kolkata',
      claims: { email: 'Jane.Doe+cal@gmail.com', sub: 'g-123', name: 'Jane Doe' },
    });

    expect(location).toBe(`${WEB}/app`);
    expect(String(callback.headers['set-cookie'])).toMatch(/sid=[\w-]{43}/);
    const user = await prisma.user.findFirstOrThrow();
    expect(user).toMatchObject({
      email: 'jane.doe+cal@gmail.com',
      googleSub: 'g-123',
      passwordHash: null,
      username: 'jane-doe-cal',
      name: 'Jane Doe',
      timeZone: 'Asia/Kolkata',
    });
    expect(user.emailVerifiedAt).toBeInstanceOf(Date);
    const me = await client.get('/api/v1/auth/me');
    expect(me.body.data.me).toMatchObject({
      googleLinked: true,
      hasPassword: false,
      emailVerified: true,
    });
    const schedule = await prisma.schedule.findFirstOrThrow({ include: { rules: true } });
    expect(schedule).toMatchObject({ ownerId: user.id, isDefault: true, timeZone: 'Asia/Kolkata' });
    expect(schedule.rules).toHaveLength(5);
  });

  it('falls back to UTC for a missing or invalid tz', async () => {
    const client = await authClient(app());

    await googleFlow(client, { intent: 'signup', tz: 'Mars/Base' });

    expect((await prisma.user.findFirstOrThrow()).timeZone).toBe('UTC');
  });

  it('creates another account while others exist (multi-user)', async () => {
    await signupOwner();
    const client = await authClient(app());

    const { location } = await googleFlow(client, {
      intent: 'signup',
      claims: { email: 'sam@gmail.com', sub: 'g-sam' },
    });

    expect(location).toBe(`${WEB}/app`);
    expect(await prisma.user.count()).toBe(2);
  });

  it('never links by email: an existing account is told to sign in and link from Settings', async () => {
    await createOwner(prisma, { email: 'jane@gmail.com', password: PASSWORD });
    const client = await authClient(app());

    const { location } = await googleFlow(client, {
      intent: 'signup',
      claims: { email: 'jane@gmail.com', sub: 'g-jane' },
    });

    expect(location).toBe(`${WEB}/auth/login?error=email_exists`);
    expect(await prisma.user.count()).toBe(1);
    expect((await prisma.user.findFirstOrThrow()).googleSub).toBeNull();
  });

  it("picks a free username when the email name is already someone's page", async () => {
    await createOwner(prisma, { username: 'priya' });
    const client = await authClient(app());

    await googleFlow(client, {
      intent: 'signup',
      claims: { email: 'priya@gmail.com', sub: 'g-priya' },
    });

    const created = await prisma.user.findUniqueOrThrow({ where: { googleSub: 'g-priya' } });
    expect(created.username).toMatch(/^priya-[a-z0-9]{4}$/);
  });

  it('refuses when the operator closed sign-up', async () => {
    const client = await authClient(app({ SIGNUP_MODE: 'closed' }));

    const { location } = await googleFlow(client, { intent: 'signup' });

    expect(location).toBe(`${WEB}/auth/login?error=signup_closed`);
    expect(await prisma.user.count()).toBe(0);
  });
});

describe('login intent', () => {
  it('refuses a Google account that is not linked (no auto-linking by email)', async () => {
    await createOwner(prisma, { email: 'jane@gmail.com', password: PASSWORD });
    const client = await authClient(app());

    const { location } = await googleFlow(client, { claims: { email: 'jane@gmail.com' } });

    expect(location).toBe(`${WEB}/auth/login?error=google_not_linked`);
    expect(await prisma.session.count()).toBe(0);
  });

  it('signs in the linked owner with a fresh session and goes to next', async () => {
    await createOwner(prisma, { email: 'jane@example.com', googleSub: 'google-sub-1' });
    const client = await authClient(app());

    const { location } = await googleFlow(client, { next: '/app/settings?tab=security' });

    expect(location).toBe(`${WEB}/app/settings?tab=security`);
    expect((await client.get('/api/v1/auth/me')).status).toBe(200);
  });

  it.each([
    'https://evil.com',
    '//evil.com',
    '/\\evil.com',
    '/application',
    'javascript:alert(1)',
    '/app//evil.com',
  ])('ignores the open redirect next=%s', async (next) => {
    await createOwner(prisma, { email: 'jane@example.com', googleSub: 'google-sub-1' });
    const client = await authClient(app());

    const { location } = await googleFlow(client, { next });

    expect(location).toBe(`${WEB}/app`);
  });
});

describe('link intent and unlink', () => {
  async function signedInOwner(googleSub: string | null = null) {
    await createOwner(prisma, {
      email: 'jane@example.com',
      password: PASSWORD,
      ...(googleSub === null ? {} : { googleSub }),
    });
    const client = await authClient(app());
    await client.post('/api/v1/auth/login', { email: 'jane@example.com', password: PASSWORD });
    return client;
  }

  it('links the Google account to the signed-in owner', async () => {
    const client = await signedInOwner();

    const { location } = await googleFlow(client, { intent: 'link', next: '/app/settings' });

    expect(location).toBe(`${WEB}/app/settings`);
    expect((await prisma.user.findFirstOrThrow()).googleSub).toBe('google-sub-1');
  });

  it('refuses when the owner is already linked to a different Google account', async () => {
    const client = await signedInOwner('another-google-sub');

    const { location } = await googleFlow(client, { intent: 'link' });

    expect(location).toBe(`${WEB}/app/settings/security?error=google_already_linked`);
  });

  it('fails the link if the browser is no longer signed in as that owner', async () => {
    const client = await signedInOwner();
    const start = await client.agent.get('/api/v1/auth/google/start?intent=link');
    await client.post('/api/v1/auth/logout');
    const approved = idp.approve(String(start.headers.location));

    const res = await client.agent.get('/api/v1/auth/google/callback').query(approved);

    expect(String(res.headers.location)).toBe(`${WEB}/app/settings/security?error=oauth_state`);
    expect((await prisma.user.findFirstOrThrow()).googleSub).toBeNull();
  });

  it('unlink requires a password (400 PASSWORD_REQUIRED for Google-only)', async () => {
    const client = await authClient(app());
    await googleFlow(client, { intent: 'signup' });
    await client.refreshCsrf();

    const res = await client.agent
      .delete('/api/v1/auth/google')
      .set('X-Forwarded-For', '203.0.113.10')
      .set('x-csrf-token', client.csrfToken);

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('PASSWORD_REQUIRED');
  });

  it('unlinks when the owner has a password', async () => {
    const client = await signedInOwner('google-sub-1');

    const res = await client.agent
      .delete('/api/v1/auth/google')
      .set('x-csrf-token', client.csrfToken);

    expect(res.status).toBe(200);
    expect(res.body.data.me.googleLinked).toBe(false);
  });

  it('unlink when not linked → 400 GOOGLE_NOT_LINKED', async () => {
    const client = await signedInOwner();

    const res = await client.agent
      .delete('/api/v1/auth/google')
      .set('x-csrf-token', client.csrfToken);

    expect(res.body.error.code).toBe('GOOGLE_NOT_LINKED');
  });

  it('unlink requires a session (401) and CSRF (403)', async () => {
    await request(app()).delete('/api/v1/auth/google').expect(403);
    const anonymous = await authClient(app());
    await anonymous.agent
      .delete('/api/v1/auth/google')
      .set('x-csrf-token', anonymous.csrfToken)
      .expect(401);
  });
});
