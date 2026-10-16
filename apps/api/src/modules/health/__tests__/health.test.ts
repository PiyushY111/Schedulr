import { Redis } from 'ioredis';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, inject } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';

import { appWith } from '../../../__tests__/helpers';

const never = () => new Promise<never>(() => undefined);

describe('GET /health', () => {
  it('is always 200 without touching dependencies', async () => {
    const app = appWith({
      prisma: { $queryRaw: () => Promise.reject(new Error('down')) } as unknown as PrismaClient,
      redis: { ping: () => Promise.reject(new Error('down')) } as unknown as Redis,
    });

    const res = await request(app).get('/health');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, data: { status: 'ok' } });
  });
});

describe('GET /ready with stubbed dependencies', () => {
  it('reports 503 with db: fail when the database rejects', async () => {
    const app = appWith({
      prisma: { $queryRaw: () => Promise.reject(new Error('down')) } as unknown as PrismaClient,
    });

    const res = await request(app).get('/ready');

    expect(res.status).toBe(503);
    expect(res.body.error).toMatchObject({
      code: 'SERVICE_UNAVAILABLE',
      details: { db: 'fail', redis: 'ok' },
    });
  });

  it('reports 503 with redis: fail when Redis hangs past the timeout', async () => {
    const app = appWith({ redis: { ping: never } as unknown as Redis });

    const res = await request(app).get('/ready');

    expect(res.status).toBe(503);
    expect(res.body.error.details).toEqual({ db: 'ok', redis: 'fail' });
  });

  it('reports 503 while shutting down, without checking dependencies', async () => {
    const app = appWith({ lifecycle: { isShuttingDown: () => true } });

    const res = await request(app).get('/ready');

    expect(res.status).toBe(503);
    expect(res.body.error.details).toEqual({ shuttingDown: true });
  });
});

describe('GET /ready with real Postgres and Redis', () => {
  let prisma: PrismaClient;
  let redis: Redis;

  beforeAll(() => {
    prisma = createPrismaClient({ url: inject('databaseUrl') });
    redis = new Redis(inject('redisUrl'));
  });

  afterAll(async () => {
    await prisma.$disconnect();
    await redis.quit();
  });

  it('is 200 when both answer', async () => {
    const res = await request(appWith({ prisma, redis })).get('/ready');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, data: { db: 'ok', redis: 'ok' } });
  });
});
