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
import { hashToken } from '../../../lib/tokens';

const WEB = 'http://localhost:5173';
const REDIRECT_URI = 'http://localhost:3100/api/v1/auth/google/callback';
const TOKEN = 'a'.repeat(43);
const INVITEE = 'sam@example.com';

let prisma: PrismaClient;
let redis: Redis;
let idp: FakeOidcIssuer;
let app: () => ReturnType<typeof appWith>;

beforeAll(async () => {
  prisma = createPrismaClient({ url: inject('databaseUrl') });
  redis = new Redis(inject('redisUrl'));
  idp = await startFakeOidcIssuer();
  const env = testEnv({
    WEB_PUBLIC_URL: WEB,
    GOOGLE_CLIENT_ID: idp.clientId,
    GOOGLE_CLIENT_SECRET: idp.clientSecret,
    GOOGLE_REDIRECT_URI: REDIRECT_URI,
    // Invites work with plain sign-up closed; Google must not create owners meanwhile.
    SIGNUP_MODE: 'closed',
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

async function seedInvite() {
  const { user: owner } = await createOwner(prisma, { name: 'Asha Rao' });
  await prisma.teamInvite.create({
    data: {
      ownerId: owner.id,
      email: INVITEE,
      tokenHash: hashToken(TOKEN),
      expiresAt: new Date(Date.now() + 86_400_000),
    },
  });
  return owner;
}

async function googleInvite(client: AuthClient, claims: Partial<FakeIdTokenClaims>) {
  const params = new URLSearchParams({ intent: 'invite', invite: TOKEN, tz: 'Asia/Kolkata' });
  const start = await client.agent.get(`/api/v1/auth/google/start?${params.toString()}`);
  const approved = idp.approve(String(start.headers.location), claims);
  const callback = await client.agent.get('/api/v1/auth/google/callback').query(approved);
  return String(callback.headers.location);
}

describe('Continue with Google on a co-host invite', () => {
  it('creates a Google-only CO_HOST for the invited address and signs them in', async () => {
    const owner = await seedInvite();
    const client = await authClient(app());

    const location = await googleInvite(client, { email: INVITEE, sub: 'google-sam' });

    expect(location).toBe(`${WEB}/app`);
    const user = await prisma.user.findUniqueOrThrow({ where: { email: INVITEE } });
    expect(user).toMatchObject({
      role: 'CO_HOST',
      teamOwnerId: owner.id,
      googleSub: 'google-sam',
      passwordHash: null,
      timeZone: 'Asia/Kolkata',
    });
    expect((await client.get('/api/v1/auth/me')).body.data.me.role).toBe('CO_HOST');
  });

  it('refuses a Google account with another email and creates nobody', async () => {
    await seedInvite();
    const client = await authClient(app());

    const location = await googleInvite(client, { email: 'mallory@example.com', sub: 'google-m' });

    expect(location).toBe(`${WEB}/auth/invite/${TOKEN}?error=invite_email_mismatch`);
    expect(await prisma.user.count({ where: { role: 'CO_HOST' } })).toBe(0);
    expect(await prisma.teamInvite.count({ where: { usedAt: null } })).toBe(1);
  });

  it('refuses a used invite', async () => {
    await seedInvite();
    await prisma.teamInvite.updateMany({ data: { usedAt: new Date() } });
    const client = await authClient(app());

    const location = await googleInvite(client, { email: INVITEE, sub: 'google-sam' });

    expect(location).toBe(`${WEB}/auth/invite/${TOKEN}?error=invite_invalid`);
  });

  it('never creates an account from a plain Google login without an invite', async () => {
    await seedInvite();
    const client = await authClient(app());
    const start = await client.agent.get('/api/v1/auth/google/start?intent=login');
    const approved = idp.approve(String(start.headers.location), {
      email: INVITEE,
      sub: 'google-sam',
    });

    const callback = await client.agent.get('/api/v1/auth/google/callback').query(approved);

    expect(String(callback.headers.location)).toBe(`${WEB}/auth/login?error=google_not_linked`);
    expect(await prisma.user.count({ where: { email: INVITEE } })).toBe(0);
  });

  it('needs the invite token to start', async () => {
    const client = await authClient(app());

    const res = await client.agent.get('/api/v1/auth/google/start?intent=invite');

    expect(res.status).toBe(400);
  });
});
