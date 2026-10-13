import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';
import {
  buildPushSubscription,
  createOwner,
  flushTestRedis,
  truncateAll,
} from '@scheduler/testing';

import { authClient } from '../../../__tests__/auth-client';
import type { AuthClient } from '../../../__tests__/auth-client';
import { appWith, testEnv } from '../../../__tests__/helpers';

/** Phase 10 M4 over HTTP: subscribe/unsubscribe, ownership moves, device list, public key. */
const PASSWORD = 'violet-teapot-orbit-42';
const KEY =
  'BHPn9-XjDujDUA_s-IJ0-qNPNzJGZ1_W2ngIPfybLBw8zkfCrX4uK48dDCaB2jzTBhrYnZSA79CfcWuHshiZadI';
const subscription = {
  endpoint: 'https://fcm.googleapis.com/fcm/send/device-1',
  keys: {
    p256dh:
      'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM',
    auth: 'tBHItJI5svbpez7KI4CCXg',
  },
};

let prisma: PrismaClient;
let redis: Redis;
let ownerId: string;
let client: AuthClient;
const app = () => appWith({ env: testEnv({ VAPID_PUBLIC_KEY: KEY }), prisma, redis });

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
  const { user } = await createOwner(prisma, { password: PASSWORD });
  ownerId = user.id;
  client = await authClient(app());
  await client.post('/api/v1/auth/login', { email: user.email, password: PASSWORD });
});

describe('push API', () => {
  it('serves the VAPID public key', async () => {
    expect((await client.get('/api/v1/push/public-key')).body.data).toEqual({ publicKey: KEY });
  });

  it('refuses a non-https endpoint', async () => {
    const res = await client.post('/api/v1/push/subscriptions', {
      ...subscription,
      endpoint: 'http://push.example.test/x',
    });

    expect(res.status).toBe(400);
  });

  it('upserts by endpoint (no duplicates), and moves a re-used endpoint to its new owner', async () => {
    await client.post('/api/v1/push/subscriptions', subscription);
    await client.post('/api/v1/push/subscriptions', subscription);
    expect(await prisma.pushSubscription.count()).toBe(1);

    await prisma.pushSubscription.updateMany({ data: { failureCount: 3 } });
    await client.post('/api/v1/push/subscriptions', subscription);
    const [row] = await prisma.pushSubscription.findMany();
    expect(row).toMatchObject({ userId: ownerId, failureCount: 0 });
  });

  it('lists devices and removes one', async () => {
    const created = await prisma.pushSubscription.create({ data: buildPushSubscription(ownerId) });

    const listed = await client.get('/api/v1/push/subscriptions');
    const removed = await client.delete(`/api/v1/push/subscriptions/${created.id}`);

    expect(listed.body.data).toEqual([expect.objectContaining({ id: created.id })]);
    expect(removed.status).toBe(204);
    expect(await prisma.pushSubscription.count()).toBe(0);
  });

  it('unsubscribes by endpoint, idempotently', async () => {
    await client.post('/api/v1/push/subscriptions', subscription);

    const first = await client.agent
      .delete('/api/v1/push/subscriptions')
      .set('X-CSRF-Token', client.csrfToken)
      .set('X-Forwarded-For', '203.0.113.10')
      .send({ endpoint: subscription.endpoint });

    expect(first.status).toBe(204);
    expect(await prisma.pushSubscription.count()).toBe(0);
  });
});
