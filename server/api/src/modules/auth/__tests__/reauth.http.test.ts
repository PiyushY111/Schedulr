import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';
import { createGoogleIdentityClient } from '@scheduler/integrations';
import { createOwner, flushTestRedis, truncateAll } from '@scheduler/testing';
import { startFakeOidcIssuer } from '@scheduler/testing/oidc';
import type { FakeIdTokenClaims, FakeOidcIssuer } from '@scheduler/testing/oidc';

import { authClient } from '../../../__tests__/auth-client';
import type { AuthClient } from '../../../__tests__/auth-client';
import { appWith, testEnv } from '../../../__tests__/helpers';
import { REAUTH_MAX_AGE_MS } from '../../../middleware/require-recent-auth';
import { SESSION_KEY_PREFIX } from '../../sessions/session.cache';

/** Phase 8 M3 through the real app (Postgres + Redis + a fake Google issuer). */
const WEB = 'http://localhost:5173';
const REDIRECT_URI = 'http://localhost:3100/api/v1/auth/google/callback';
const PASSWORD = 'violet-teapot-orbit-42';
const EMAIL = 'jane@example.com';
const SENSITIVE = '/api/v1/me/sessions/revoke-others';

let prisma: PrismaClient;
let redis: Redis;
let idp: FakeOidcIssuer;
let app: () => ReturnType<typeof appWith>;
let ipCount = 0;

beforeAll(async () => {
  prisma = createPrismaClient({ url: inject('databaseUrl') });
  redis = new Redis(inject('redisUrl'));
  idp = await startFakeOidcIssuer();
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
  app = () => appWith({ env, prisma, redis, googleIdentity });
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

async function signedIn(): Promise<AuthClient> {
  ipCount += 1;
  const client = await authClient(app(), `203.0.113.${String(ipCount)}`);
  const res = await client.post('/api/v1/auth/login', { email: EMAIL, password: PASSWORD });
  expect(res.status).toBe(200);
  return client;
}

/** The session signed in longer ago than the re-auth window (DB row aged, cache dropped). */
async function ageSessions() {
  const past = new Date(Date.now() - REAUTH_MAX_AGE_MS - 60_000);
  await prisma.session.updateMany({ data: { createdAt: past } });
  for (const key of await redis.keys(`${SESSION_KEY_PREFIX}*`)) await redis.del(key);
}

const sessionCookie = (res: { headers: Record<string, unknown> }) =>
  ([] as string[]).concat((res.headers['set-cookie'] as string[] | undefined) ?? []).join(';');

describe('password re-auth', () => {
  beforeEach(async () => {
    await createOwner(prisma, { email: EMAIL, password: PASSWORD });
  });

  it('lets a fresh login make sensitive changes', async () => {
    const client = await signedIn();

    expect((await client.post(SENSITIVE)).status).toBe(200);
  });

  it('answers 403 REAUTH_REQUIRED once the sign-in is older than 10 minutes', async () => {
    const client = await signedIn();
    await ageSessions();

    const res = await client.post(SENSITIVE);

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('REAUTH_REQUIRED');
  });

  it('rotates the session on the right password, after which the change goes through', async () => {
    const client = await signedIn();
    await ageSessions();
    const before = await prisma.session.findFirstOrThrow({ where: { revokedAt: null } });
    const oldToken = client.csrfToken;

    const res = await client.post('/api/v1/auth/reauth', { password: PASSWORD });

    expect(res.status).toBe(200);
    expect(sessionCookie(res)).toContain('sid=');
    expect(client.csrfToken).not.toBe(oldToken);
    const old = await prisma.session.findUniqueOrThrow({ where: { id: before.id } });
    expect(old.revokedAt).not.toBeNull();
    expect((await client.post(SENSITIVE)).status).toBe(200);
  });

  it('answers 401 on a wrong password and shares the login lockout', async () => {
    const client = await signedIn();

    for (let attempt = 0; attempt < 5; attempt += 1) {
      expect(
        (await client.post('/api/v1/auth/reauth', { password: 'nope-nope-nope' })).status,
      ).toBe(401);
    }
    const locked = await client.post('/api/v1/auth/reauth', { password: PASSWORD });

    expect(locked.status).toBe(429);
    expect(locked.body.error.code).toBe('ACCOUNT_LOCKED');
  });

  it('needs a session', async () => {
    const anonymous = await authClient(app(), '198.51.100.200');

    expect((await anonymous.post('/api/v1/auth/reauth', { password: PASSWORD })).status).toBe(401);
  });
});

describe('Google re-auth', () => {
  async function googleOwnerClient() {
    await createOwner(prisma, { email: EMAIL, password: PASSWORD, googleSub: 'google-sub-1' });
    return signedIn();
  }

  async function reauthWithGoogle(client: AuthClient, claims: Partial<FakeIdTokenClaims>) {
    const start = await client.agent.get('/api/v1/auth/google/start?intent=reauth&next=/app');
    const googleUrl = new URL(String(start.headers.location));
    expect(googleUrl.searchParams.get('prompt')).toBe('login');
    expect(googleUrl.searchParams.get('max_age')).toBe('0');
    const approved = idp.approve(googleUrl, claims);
    const callback = await client.agent.get('/api/v1/auth/google/callback').query(approved);
    return String(callback.headers.location);
  }

  const secondsAgo = (seconds: number) => Math.floor(Date.now() / 1000) - seconds;

  it('accepts a fresh Google sign-in by the linked account and rotates the session', async () => {
    const client = await googleOwnerClient();
    await ageSessions();

    const location = await reauthWithGoogle(client, { auth_time: secondsAgo(10) });

    expect(location).toBe(`${WEB}/app`);
    await client.refreshCsrf();
    expect((await client.post(SENSITIVE)).status).toBe(200);
  });

  it('rejects an auth_time older than 5 minutes', async () => {
    const client = await googleOwnerClient();

    const location = await reauthWithGoogle(client, { auth_time: secondsAgo(6 * 60) });

    expect(location).toBe(`${WEB}/app/settings/security?error=reauth_failed`);
  });

  it('rejects a different Google account than the linked one', async () => {
    const client = await googleOwnerClient();

    const location = await reauthWithGoogle(client, {
      sub: 'someone-else',
      auth_time: secondsAgo(10),
    });

    expect(location).toBe(`${WEB}/app/settings/security?error=reauth_failed`);
  });
});

describe('linking Google needs a recent sign-in', () => {
  it('sends a stale session back to settings instead of to Google', async () => {
    await createOwner(prisma, { email: EMAIL, password: PASSWORD });
    const client = await signedIn();
    await ageSessions();

    const start = await client.agent.get('/api/v1/auth/google/start?intent=link');

    expect(String(start.headers.location)).toBe(
      `${WEB}/app/settings/security?error=reauth_required`,
    );
  });
});
