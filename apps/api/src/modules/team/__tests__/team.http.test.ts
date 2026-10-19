import type { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';
import { createQueue, QueueName } from '@scheduler/jobs';
import type { SendAuthEmailPayload } from '@scheduler/jobs';
import { createCoHost, createOwner, flushTestRedis, truncateAll } from '@scheduler/testing';

import { authClient } from '../../../__tests__/auth-client';
import type { AuthClient } from '../../../__tests__/auth-client';
import { appWith, testEnv } from '../../../__tests__/helpers';
import { hashToken } from '../../../lib/tokens';

const WEB = 'http://localhost:5173';
const PASSWORD = 'violet-teapot-orbit-42';
const INVITEE = 'sam@example.com';
const ACCEPT = { name: 'Sam Lee', password: 'amber-lantern-quartz-77', timeZone: 'Europe/London' };

let prisma: PrismaClient;
let redis: Redis;
let emailQueue: Queue;
let ipCounter = 0;
const app = (overrides: Record<string, string> = {}) =>
  appWith({ env: testEnv({ WEB_PUBLIC_URL: WEB, ...overrides }), prisma, redis, emailQueue });
/** A fresh client IP per browser, so per-IP limits never couple tests. */
const nextIp = () => `198.51.100.${String((ipCounter++ % 200) + 1)}`;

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

async function invites(): Promise<SendAuthEmailPayload[]> {
  const jobs = await emailQueue.getJobs(['waiting', 'delayed', 'prioritized']);
  return [...jobs]
    .sort((a, b) => a.timestamp - b.timestamp)
    .map((job) => job.data as SendAuthEmailPayload)
    .filter((payload) => payload.kind === 'co-host-invite');
}

/** The token from the newest invite link, as if the invitee clicked it. */
async function latestToken(): Promise<string> {
  const [payload] = (await invites()).slice(-1);
  return new URL(payload?.data.link ?? 'http://missing/x').pathname.split('/').pop() ?? '';
}

async function signIn(email: string, password: string, overrides = {}): Promise<AuthClient> {
  const client = await authClient(app(overrides), nextIp());
  const res = await client.post('/api/v1/auth/login', { email, password });
  expect(res.status).toBe(200);
  return client;
}

async function ownerClient(overrides = {}) {
  const { user } = await createOwner(prisma, {
    email: 'asha@example.com',
    name: 'Asha Rao',
    password: PASSWORD,
  });
  return { owner: user, client: await signIn(user.email, PASSWORD, overrides) };
}

async function inviteAndToken(client: AuthClient, email = INVITEE) {
  const res = await client.post('/api/v1/team/invites', { email, name: 'Sam Lee' });
  expect(res.status).toBe(201);
  return latestToken();
}

async function accept(token: string, overrides = {}) {
  const client = await authClient(app(overrides), nextIp());
  const res = await client.post(`/api/v1/auth/invites/${token}/accept`, ACCEPT);
  return { client, res };
}

describe('POST /team/invites', () => {
  it('queues a co-host-invite email whose link opens the accept page', async () => {
    const { client } = await ownerClient();

    const res = await client.post('/api/v1/team/invites', { email: 'Sam@Example.com' });

    expect(res.status).toBe(201);
    expect(res.body.data.invite).toMatchObject({ email: INVITEE, name: null, expired: false });
    const [email] = await invites();
    expect(email?.to).toBe(INVITEE);
    expect(email?.data.inviterName).toBe('Asha Rao');
    expect(email?.data.link).toMatch(/^http:\/\/localhost:5173\/auth\/invite\/[\w-]{43}$/);
  });

  it('stores only the token hash, expiring in 7 days', async () => {
    const { client } = await ownerClient();

    const token = await inviteAndToken(client);

    const row = await prisma.teamInvite.findFirstOrThrow();
    expect(row.tokenHash).toBe(hashToken(token));
    const days = (row.expiresAt.getTime() - row.createdAt.getTime()) / 86_400_000;
    expect(days).toBeCloseTo(7, 2);
  });

  it('refuses an email that already has an account (409 EMAIL_TAKEN)', async () => {
    const { client } = await ownerClient();
    await createOwner(prisma, { email: INVITEE });

    const res = await client.post('/api/v1/team/invites', { email: INVITEE });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('EMAIL_TAKEN');
  });

  it('refuses a second open invite to the same email (409 INVITE_PENDING)', async () => {
    const { client } = await ownerClient();
    await inviteAndToken(client);

    const res = await client.post('/api/v1/team/invites', { email: INVITEE });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('INVITE_PENDING');
  });

  it('replaces an expired invite instead of refusing it', async () => {
    const { client } = await ownerClient();
    await inviteAndToken(client);
    await prisma.teamInvite.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });

    const res = await client.post('/api/v1/team/invites', { email: INVITEE });

    expect(res.status).toBe(201);
    expect(await prisma.teamInvite.count({ where: { revokedAt: null } })).toBe(1);
  });
});

describe('GET /auth/invites/:token', () => {
  it('shows who invited whom, without the owner email', async () => {
    const { client } = await ownerClient();
    const token = await inviteAndToken(client);

    const res = await (await authClient(app(), nextIp())).get(`/api/v1/auth/invites/${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data.invite).toMatchObject({
      email: INVITEE,
      name: 'Sam Lee',
      ownerName: 'Asha Rao',
    });
    expect(JSON.stringify(res.body)).not.toContain('asha@example.com');
  });

  it('answers 410 INVITE_INVALID for an unknown token', async () => {
    const res = await (
      await authClient(app(), nextIp())
    ).get(`/api/v1/auth/invites/${'x'.repeat(43)}`);

    expect(res.status).toBe(410);
    expect(res.body.error.code).toBe('INVITE_INVALID');
  });
});

describe('POST /auth/invites/:token/accept', () => {
  it('creates a verified CO_HOST of the owner and signs them in', async () => {
    const { owner, client } = await ownerClient();
    const token = await inviteAndToken(client);

    const { client: coHost, res } = await accept(token);

    expect(res.status).toBe(201);
    expect(res.body.data.me).toMatchObject({ email: INVITEE, role: 'CO_HOST', name: 'Sam Lee' });
    const me = await coHost.get('/api/v1/auth/me');
    expect(me.body.data.me).toMatchObject({ role: 'CO_HOST', emailVerified: true });
    const user = await prisma.user.findUniqueOrThrow({ where: { email: INVITEE } });
    expect(user).toMatchObject({
      role: 'CO_HOST',
      teamOwnerId: owner.id,
      timeZone: 'Europe/London',
    });
    expect(await prisma.schedule.count({ where: { ownerId: user.id, isDefault: true } })).toBe(1);
  });

  it('is single use: a second accept answers 410', async () => {
    const { client } = await ownerClient();
    const token = await inviteAndToken(client);
    await accept(token);

    const { res } = await accept(token);

    expect(res.status).toBe(410);
    expect(res.body.error.code).toBe('INVITE_INVALID');
  });

  it('refuses an expired invite with 410', async () => {
    const { client } = await ownerClient();
    const token = await inviteAndToken(client);
    await prisma.teamInvite.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });

    const { res } = await accept(token);

    expect(res.status).toBe(410);
    expect(await prisma.user.count({ where: { email: INVITEE } })).toBe(0);
  });

  it('refuses a revoked invite with 410', async () => {
    const { client } = await ownerClient();
    const token = await inviteAndToken(client);
    const { id } = await prisma.teamInvite.findFirstOrThrow();
    expect((await client.delete(`/api/v1/team/invites/${id}`)).status).toBe(204);

    const { res } = await accept(token);

    expect(res.status).toBe(410);
  });

  it('asks a signed-in browser to log out first (409 ALREADY_SIGNED_IN)', async () => {
    const { client } = await ownerClient();
    const token = await inviteAndToken(client);

    const res = await client.post(`/api/v1/auth/invites/${token}/accept`, ACCEPT);

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('ALREADY_SIGNED_IN');
  });

  it('still works when plain sign-up is closed, which stays closed', async () => {
    const closed = { SIGNUP_MODE: 'closed' };
    const { client } = await ownerClient(closed);
    const token = await inviteAndToken(client);
    const visitor = await authClient(app(closed), nextIp());

    const signup = await visitor.post('/api/v1/auth/signup', {
      email: 'stranger@example.com',
      password: PASSWORD,
      name: 'Stranger',
      username: 'stranger',
      timeZone: 'UTC',
    });
    const { res } = await accept(token, closed);

    expect(signup.status).toBe(403);
    expect(signup.body.error.code).toBe('SIGNUP_CLOSED');
    expect(res.status).toBe(201);
  });

  it('gives a co-host no public page', async () => {
    const { client } = await ownerClient();
    await accept(await inviteAndToken(client));
    const { username } = await prisma.user.findUniqueOrThrow({ where: { email: INVITEE } });

    const res = await (await authClient(app(), nextIp())).get(`/api/v1/public/users/${username}`);

    expect(res.status).toBe(404);
  });
});

describe('managing the team', () => {
  it('lists the owner, active co-hosts and open invites', async () => {
    const { owner, client } = await ownerClient();
    await accept(await inviteAndToken(client));
    await client.post('/api/v1/team/invites', { email: 'kim@example.com' });

    const res = await client.get('/api/v1/team');

    expect(res.status).toBe(200);
    const { members, invites: open } = res.body.data.team;
    expect(members.map((m: { email: string; role: string }) => [m.email, m.role])).toEqual([
      [owner.email, 'OWNER'],
      [INVITEE, 'CO_HOST'],
    ]);
    expect(open.map((i: { email: string }) => i.email)).toEqual(['kim@example.com']);
  });

  it('resend rotates the link: the old token dies, the new one works', async () => {
    const { client } = await ownerClient();
    const oldToken = await inviteAndToken(client);
    const { id } = await prisma.teamInvite.findFirstOrThrow();

    const res = await client.post(`/api/v1/team/invites/${id}/resend`);
    const newToken = await latestToken();

    expect(res.status).toBe(200);
    expect(newToken).not.toBe(oldToken);
    expect((await accept(oldToken)).res.status).toBe(410);
    expect((await accept(newToken)).res.status).toBe(201);
  });

  it('removing a co-host signs them out, blocks sign-in and hides them', async () => {
    const { client } = await ownerClient();
    const { client: coHost } = await accept(await inviteAndToken(client));
    const user = await prisma.user.findUniqueOrThrow({ where: { email: INVITEE } });

    const res = await client.delete(`/api/v1/team/members/${user.id}`);

    expect(res.status).toBe(204);
    expect((await coHost.get('/api/v1/auth/me')).status).toBe(401);
    const login = await (
      await authClient(app(), nextIp())
    ).post('/api/v1/auth/login', {
      email: INVITEE,
      password: ACCEPT.password,
    });
    expect(login.status).toBe(401);
    const team = await client.get('/api/v1/team');
    expect(team.body.data.team.members).toHaveLength(1);
    const row = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(row.deactivatedAt).not.toBeNull();
  });

  it("cannot touch another owner's co-hosts or invites (404)", async () => {
    const { client } = await ownerClient();
    const { user: other } = await createOwner(prisma);
    const { user: theirCoHost } = await createCoHost(prisma, other.id);
    const theirInvite = await prisma.teamInvite.create({
      data: {
        ownerId: other.id,
        email: 'theirs@example.com',
        tokenHash: hashToken('their-token'),
        expiresAt: new Date(Date.now() + 86_400_000),
      },
    });

    expect((await client.delete(`/api/v1/team/members/${theirCoHost.id}`)).status).toBe(404);
    expect((await client.delete(`/api/v1/team/invites/${theirInvite.id}`)).status).toBe(404);
    expect((await client.post(`/api/v1/team/invites/${theirInvite.id}/resend`)).status).toBe(404);
  });

  it('keeps the team page from co-hosts (403)', async () => {
    const { owner } = await ownerClient();
    const { user, password } = await createCoHost(prisma, owner.id);
    const coHost = await signIn(user.email, password);

    expect((await coHost.get('/api/v1/team')).status).toBe(403);
    expect((await coHost.post('/api/v1/team/invites', { email: 'x@example.com' })).status).toBe(
      403,
    );
  });

  it('refuses to delete an owner account while co-hosts remain (409)', async () => {
    const { owner, client } = await ownerClient();
    await createCoHost(prisma, owner.id);

    const res = await client.post('/api/v1/me/delete-account', { username: owner.username });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('ACCOUNT_HAS_TEAM_MEMBERS');
  });
});
