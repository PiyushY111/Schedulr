import type { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';
import { createGoogleIdentityClient } from '@scheduler/integrations';
import { createQueue, QueueName } from '@scheduler/jobs';
import type { SendAuthEmailPayload } from '@scheduler/jobs';
import { createOwner, flushTestRedis, truncateAll } from '@scheduler/testing';
import { startFakeOidcIssuer } from '@scheduler/testing/oidc';
import type { FakeOidcIssuer } from '@scheduler/testing/oidc';

import { authClient } from '../../../../__tests__/auth-client';
import type { AuthClient } from '../../../../__tests__/auth-client';
import { appWith, testEnv } from '../../../../__tests__/helpers';
import { REAUTH_MAX_AGE_MS } from '../../../../middleware/require-recent-auth';
import { SESSION_KEY_PREFIX } from '../../../sessions/session.cache';
import { totpCode, totpStep } from '../totp';

/** F01 through the real app: Postgres, Redis, the email queue and a fake Google issuer. */
const WEB = 'http://localhost:5173';
const REDIRECT_URI = 'http://localhost:3100/api/v1/auth/google/callback';
const PASSWORD = 'violet-teapot-orbit-42';
const EMAIL = 'jane@example.com';
const GOOGLE_SUB = 'google-sub-2fa';
const STEP_MS = 30_000;
const API = '/api/v1/auth';
const SENSITIVE = '/api/v1/me/sessions/revoke-others';

let prisma: PrismaClient;
let redis: Redis;
let idp: FakeOidcIssuer;
let emailQueue: Queue;
/** The API's clock runs ahead of the wall clock by this much, to reach the next TOTP step. */
let offsetMs = 0;
let ipCount = 0;
let app: () => ReturnType<typeof appWith>;

beforeAll(async () => {
  prisma = createPrismaClient({ url: inject('databaseUrl') });
  redis = new Redis(inject('redisUrl'));
  idp = await startFakeOidcIssuer();
  emailQueue = createQueue(QueueName.EMAIL, redis);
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
  const clock = { now: () => Date.now() + offsetMs };
  app = () => appWith({ env, prisma, redis, googleIdentity, emailQueue, clock });
});

afterAll(async () => {
  await emailQueue.close();
  await idp.stop();
  await prisma.$disconnect();
  await redis.quit();
});

beforeEach(async () => {
  offsetMs = 0;
  await truncateAll(prisma);
  await flushTestRedis(redis);
  await createOwner(prisma, { email: EMAIL, password: PASSWORD, googleSub: GOOGLE_SUB });
});

async function client(): Promise<AuthClient> {
  ipCount += 1;
  return authClient(app(), `203.0.113.${String(ipCount)}`);
}

async function signedIn(): Promise<AuthClient> {
  const browser = await client();
  expect((await browser.post(`${API}/login`, { email: EMAIL, password: PASSWORD })).status).toBe(
    200,
  );
  return browser;
}

/** The current code for `secret`; `nextStep` moves the API clock on, so it is a fresh code. */
function codeFor(secret: string, { nextStep = false } = {}): string {
  if (nextStep) offsetMs += STEP_MS;
  return totpCode(secret, totpStep(Date.now() + offsetMs));
}

async function enableTwoFactor(browser: AuthClient) {
  const setup = await browser.post(`${API}/2fa/setup`);
  expect(setup.status).toBe(200);
  const secret = setup.body.data.secret as string;
  const enabled = await browser.post(`${API}/2fa/enable`, { code: codeFor(secret) });
  expect(enabled.status).toBe(200);
  return { secret, recoveryCodes: enabled.body.data.recoveryCodes as string[], enabled };
}

/** A user with 2FA on, signed out: a fresh browser to sign in from. */
async function withTwoFactor() {
  const { secret, recoveryCodes } = await enableTwoFactor(await signedIn());
  return { secret, recoveryCodes };
}

async function passwordStep(browser: AuthClient) {
  return browser.post(`${API}/login`, { email: EMAIL, password: PASSWORD });
}

async function queuedNotices() {
  const jobs = await emailQueue.getJobs(['waiting', 'delayed', 'prioritized']);
  // Oldest first: the order things happened in.
  return [...jobs]
    .sort((a, b) => a.timestamp - b.timestamp)
    .map((job) => job.data as SendAuthEmailPayload)
    .filter((payload) => payload.kind === 'two-factor-notice')
    .map((payload) => payload.data.twoFactorEvent);
}

/** The session signed in (and stepped up) longer ago than the window; cache dropped. */
async function ageSessions() {
  const past = new Date(Date.now() - REAUTH_MAX_AGE_MS - 60_000);
  await prisma.session.updateMany({ data: { createdAt: past, stepUpAt: past } });
  for (const key of await redis.keys(`${SESSION_KEY_PREFIX}*`)) await redis.del(key);
}

const cookies = (res: { headers: Record<string, unknown> }) =>
  ([] as string[]).concat((res.headers['set-cookie'] as string[] | undefined) ?? []).join(';');

describe('turning 2FA on', () => {
  it('shows a QR code and the key once, then enables with a code and returns ten codes', async () => {
    const browser = await signedIn();

    const setup = await browser.post(`${API}/2fa/setup`);
    expect(setup.body.data.otpauthUri).toMatch(/^otpauth:\/\/totp\/Schedulr:jane%40example\.com\?/);
    expect(setup.body.data.qrSvg).toContain('<svg');
    const enabled = await browser.post(`${API}/2fa/enable`, {
      code: codeFor(setup.body.data.secret as string),
    });

    expect(enabled.status).toBe(200);
    expect(enabled.body.data.recoveryCodes).toHaveLength(10);
    expect(enabled.body.data.me.twoFactorEnabled).toBe(true);
    const status = await browser.get(`${API}/2fa`);
    expect(status.body.data).toMatchObject({ enabled: true, recoveryCodesLeft: 10 });
    expect(JSON.stringify(status.body)).not.toContain(setup.body.data.secret as string);
    expect(await queuedNotices()).toEqual(['enabled']);
  });

  it('stores the secret encrypted with its key version, and only hashes of the codes', async () => {
    const { secret, recoveryCodes } = await withTwoFactor();

    const user = await prisma.user.findUniqueOrThrow({ where: { email: EMAIL } });
    expect(user.totpSecretEncrypted).toMatch(/^v\d+\./);
    expect(user.totpSecretEncrypted).not.toContain(secret);
    const hashes = await prisma.recoveryCode.findMany({ select: { codeHash: true } });
    expect(hashes.every(({ codeHash }) => codeHash.startsWith('$argon2id$'))).toBe(true);
    expect(JSON.stringify(hashes)).not.toContain((recoveryCodes[0] ?? '').replace(/-/g, ''));
  });

  it('refuses a wrong code and keeps 2FA off', async () => {
    const browser = await signedIn();
    await browser.post(`${API}/2fa/setup`);

    const res = await browser.post(`${API}/2fa/enable`, { code: '000000' });

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('TWO_FACTOR_INVALID');
    expect((await browser.get(`${API}/2fa`)).body.data.enabled).toBe(false);
  });

  it('signs out other devices and gives this one a new session', async () => {
    const other = await signedIn();
    const browser = await signedIn();
    const before = await prisma.session.findMany({ where: { revokedAt: null } });

    const { enabled } = await enableTwoFactor(browser);

    expect(cookies(enabled)).toContain('sid=');
    const live = await prisma.session.findMany({ where: { revokedAt: null } });
    expect(live).toHaveLength(1);
    expect(before.map((session) => session.id)).not.toContain(live[0]?.id);
    expect((await other.get(`${API}/me`)).status).toBe(401);
    expect((await browser.get(`${API}/me`)).status).toBe(200);
  });

  it('needs a setup in progress, and a recent sign-in', async () => {
    const browser = await signedIn();

    const noSetup = await browser.post(`${API}/2fa/enable`, { code: '123456' });
    expect(noSetup.body.error.code).toBe('TWO_FACTOR_SETUP_EXPIRED');
    await ageSessions();
    expect((await browser.post(`${API}/2fa/setup`)).body.error.code).toBe('REAUTH_REQUIRED');
  });
});

describe('signing in with 2FA on', () => {
  it('asks for the code after the password, without a session', async () => {
    await withTwoFactor();
    const browser = await client();

    const res = await passwordStep(browser);

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ next: 'two-factor' });
    expect(cookies(res)).toContain('tfa_challenge=');
    expect(cookies(res)).not.toContain('sid=');
    // The challenge cookie is not a session: no owner route answers it.
    expect((await browser.get(`${API}/me`)).status).toBe(401);
    expect((await browser.get('/api/v1/me/sessions')).status).toBe(401);
  });

  it('starts a session with a new id once the code is right', async () => {
    const { secret } = await withTwoFactor();
    const browser = await client();
    await passwordStep(browser);

    const res = await browser.post(`${API}/2fa/verify`, {
      code: codeFor(secret, { nextStep: true }),
    });

    expect(res.status).toBe(200);
    expect(res.body.data.me.email).toBe(EMAIL);
    expect(cookies(res)).toContain('sid=');
    expect((await browser.get(`${API}/me`)).status).toBe(200);
    // Signed in with a code just now: sensitive changes go through without another prompt.
    expect((await browser.post(SENSITIVE)).status).toBe(200);
  });

  it('accepts each code once, even when two requests race', async () => {
    const { secret } = await withTwoFactor();
    const first = await client();
    const second = await client();
    await passwordStep(first);
    await passwordStep(second);
    const code = codeFor(secret, { nextStep: true });

    const results = await Promise.all([
      first.post(`${API}/2fa/verify`, { code }),
      second.post(`${API}/2fa/verify`, { code }),
    ]);

    expect(results.map((res) => res.status).sort()).toEqual([200, 401]);
    const third = await client();
    await passwordStep(third);
    expect((await third.post(`${API}/2fa/verify`, { code })).body.error.code).toBe(
      'TWO_FACTOR_INVALID',
    );
  });

  it('accepts a recovery code once, emails how many are left', async () => {
    const { recoveryCodes } = await withTwoFactor();
    const recoveryCode = (recoveryCodes[3] ?? '').toUpperCase();
    const browser = await client();
    await passwordStep(browser);

    expect((await browser.post(`${API}/2fa/verify`, { recoveryCode })).status).toBe(200);

    const again = await client();
    await passwordStep(again);
    expect((await again.post(`${API}/2fa/verify`, { recoveryCode })).status).toBe(401);
    expect((await browser.get(`${API}/2fa`)).body.data.recoveryCodesLeft).toBe(9);
    expect(await queuedNotices()).toEqual(['enabled', 'recovery-code-used']);
  });

  it('drops the challenge after 5 wrong codes, counts them in the lockout, emails once', async () => {
    const { secret } = await withTwoFactor();
    const browser = await client();
    await passwordStep(browser);

    const codes: string[] = [];
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const res = await browser.post(`${API}/2fa/verify`, { code: '000000' });
      codes.push(res.body.error.code as string);
    }

    expect(codes).toEqual([
      ...Array<string>(4).fill('TWO_FACTOR_INVALID'),
      'TWO_FACTOR_CHALLENGE_EXPIRED',
    ]);
    const late = await browser.post(`${API}/2fa/verify`, {
      code: codeFor(secret, { nextStep: true }),
    });
    expect(late.body.error.code).toBe('TWO_FACTOR_CHALLENGE_EXPIRED');
    expect(await queuedNotices()).toEqual(['enabled', 'too-many-attempts']);
    // The per-email lockout saw the wrong codes: the password step is locked now.
    expect((await passwordStep(await client())).body.error.code).toBe('ACCOUNT_LOCKED');
  });

  it('hints at the phone clock after two wrong codes', async () => {
    await withTwoFactor();
    const browser = await client();
    await passwordStep(browser);

    const first = await browser.post(`${API}/2fa/verify`, { code: '000000' });
    const second = await browser.post(`${API}/2fa/verify`, { code: '000000' });

    expect(first.body.error.details).toEqual({ attemptsLeft: 4, checkClock: false });
    expect(second.body.error.details).toEqual({ attemptsLeft: 3, checkClock: true });
  });

  it('expires the challenge after 5 minutes', async () => {
    const { secret } = await withTwoFactor();
    const browser = await client();
    await passwordStep(browser);
    const [key] = await redis.keys('2fa:challenge:*');
    expect(await redis.ttl(key ?? '')).toBeLessThanOrEqual(300);

    await redis.del(key ?? '');
    const res = await browser.post(`${API}/2fa/verify`, {
      code: codeFor(secret, { nextStep: true }),
    });

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('TWO_FACTOR_CHALLENGE_EXPIRED');
  });

  it('sends a Google sign-in to the same challenge', async () => {
    await withTwoFactor();
    const browser = await client();

    const start = await browser.agent.get(
      '/api/v1/auth/google/start?intent=login&next=/app/bookings',
    );
    const approved = idp.approve(new URL(String(start.headers.location)), { sub: GOOGLE_SUB });
    const callback = await browser.agent.get('/api/v1/auth/google/callback').query(approved);

    expect(String(callback.headers.location)).toBe(`${WEB}/auth/2fa?next=%2Fapp%2Fbookings`);
    expect(cookies(callback)).toContain('tfa_challenge=');
    expect(cookies(callback)).not.toContain('sid=');
    expect((await browser.get(`${API}/me`)).status).toBe(401);
  });

  it('keeps 2FA through a password reset: the reset leads to the code step', async () => {
    const { secret } = await withTwoFactor();
    const browser = await client();
    await browser.post(`${API}/password/forgot`, { email: EMAIL });
    await expect
      .poll(async () => (await emailQueue.getJobs(['waiting', 'prioritized'])).length)
      .toBeGreaterThan(1);
    const resetJob = (await emailQueue.getJobs(['waiting', 'prioritized']))
      .map((job) => job.data as SendAuthEmailPayload)
      .find((payload) => payload.kind === 'reset-password');
    const token = new URL(resetJob?.data.link ?? '').searchParams.get('token');

    const reset = await browser.post(`${API}/password/reset`, {
      token,
      password: 'a-brand-new-pass-phrase-9',
    });

    expect(reset.body.data).toEqual({ next: 'two-factor' });
    expect((await browser.get(`${API}/me`)).status).toBe(401);
    const verified = await browser.post(`${API}/2fa/verify`, {
      code: codeFor(secret, { nextStep: true }),
    });
    expect(verified.status).toBe(200);
  });
});

describe('step-up and turning 2FA off', () => {
  async function signedInWithTwoFactor() {
    const { secret, recoveryCodes } = await withTwoFactor();
    const browser = await client();
    await passwordStep(browser);
    await browser.post(`${API}/2fa/verify`, { code: codeFor(secret, { nextStep: true }) });
    return { browser, secret, recoveryCodes };
  }

  it('asks for a fresh code (not a password) once the code is 10 minutes old', async () => {
    const { browser, secret } = await signedInWithTwoFactor();
    await ageSessions();

    const refused = await browser.post(SENSITIVE);
    expect(refused.status).toBe(403);
    expect(refused.body.error.code).toBe('STEP_UP_REQUIRED');
    // A password re-auth alone is not enough with 2FA on.
    await browser.post(`${API}/reauth`, { password: PASSWORD });
    expect((await browser.post(SENSITIVE)).body.error.code).toBe('STEP_UP_REQUIRED');

    const stepUp = await browser.post(`${API}/2fa/step-up`, {
      code: codeFor(secret, { nextStep: true }),
    });
    expect(stepUp.status).toBe(200);
    expect((await browser.post(SENSITIVE)).status).toBe(200);
  });

  it('regenerates the recovery codes behind step-up; the old ones stop working', async () => {
    const { browser, secret, recoveryCodes } = await signedInWithTwoFactor();
    await ageSessions();
    expect((await browser.post(`${API}/2fa/recovery-codes`)).status).toBe(403);
    await browser.post(`${API}/2fa/step-up`, { code: codeFor(secret, { nextStep: true }) });

    const res = await browser.post(`${API}/2fa/recovery-codes`);

    expect(res.status).toBe(200);
    expect(res.body.data.recoveryCodes).toHaveLength(10);
    const other = await client();
    await passwordStep(other);
    expect((await other.post(`${API}/2fa/verify`, { recoveryCode: recoveryCodes[0] })).status).toBe(
      401,
    );
    expect(
      (await other.post(`${API}/2fa/verify`, { recoveryCode: res.body.data.recoveryCodes[0] }))
        .status,
    ).toBe(200);
  });

  it('turns 2FA off only with step-up, deletes the secret and codes, and emails', async () => {
    const { browser, secret } = await signedInWithTwoFactor();
    await ageSessions();
    expect((await browser.delete(`${API}/2fa`)).body.error.code).toBe('STEP_UP_REQUIRED');
    await browser.post(`${API}/2fa/step-up`, { code: codeFor(secret, { nextStep: true }) });

    const res = await browser.delete(`${API}/2fa`);

    expect(res.status).toBe(200);
    expect(res.body.data.me.twoFactorEnabled).toBe(false);
    const user = await prisma.user.findUniqueOrThrow({ where: { email: EMAIL } });
    expect(user).toMatchObject({ totpSecretEncrypted: null, totpEnabledAt: null });
    expect(await prisma.recoveryCode.count()).toBe(0);
    expect(await queuedNotices()).toEqual(['enabled', 'disabled']);
    expect((await passwordStep(await client())).body.data.me.email).toBe(EMAIL);
  });

  it('refuses a wrong step-up code', async () => {
    const { browser } = await signedInWithTwoFactor();

    const res = await browser.post(`${API}/2fa/step-up`, { code: '000000' });

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('TWO_FACTOR_INVALID');
  });
});
