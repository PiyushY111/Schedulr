import type { Job } from 'bullmq';
import type { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PrismaClient } from '@scheduler/db';
import { createOwner, flushTestRedis, truncateAll } from '@scheduler/testing';

import {
  createMaintenanceProcessor,
  HEARTBEAT_KEY,
  HEARTBEAT_TTL_SECONDS,
} from '../processors/maintenance';

import { getTestPrisma, getTestRedis, silentLogger } from './helpers';

describe('maintenance processor', () => {
  let prisma: PrismaClient;
  let redis: Redis;

  beforeAll(() => {
    prisma = getTestPrisma();
    redis = getTestRedis();
  });

  afterAll(async () => {
    await prisma.$disconnect();
    await redis.quit();
  });

  beforeEach(async () => {
    await truncateAll(prisma);
    await flushTestRedis(redis);
  });

  it('heartbeat sets the Redis key with expected TTL', async () => {
    const processor = createMaintenanceProcessor(redis);
    const mockJob = { name: 'heartbeat', data: {} } as Job;

    const result = (await processor(mockJob, { prisma, logger: silentLogger })) as {
      timestamp: string;
    };

    expect(result.timestamp).toBeDefined();

    const stored = await redis.get(HEARTBEAT_KEY);
    expect(stored).toBe(result.timestamp);

    const ttl = await redis.ttl(HEARTBEAT_KEY);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(HEARTBEAT_TTL_SECONDS);
  });

  it('purge-dead-letters deletes rows older than N days and keeps newer ones', async () => {
    const processor = createMaintenanceProcessor(redis);

    const oldDate = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000); // 40 days old
    const recentDate = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000); // 5 days old

    // Seed 2 dead-letter rows
    await prisma.deadLetterJob.createMany({
      data: [
        {
          queue: 'maintenance',
          jobId: 'old-job',
          name: 'test',
          data: {},
          failedReason: 'old failure',
          stacktrace: [],
          attemptsMade: 3,
          failedAt: oldDate,
        },
        {
          queue: 'maintenance',
          jobId: 'recent-job',
          name: 'test',
          data: {},
          failedReason: 'recent failure',
          stacktrace: [],
          attemptsMade: 3,
          failedAt: recentDate,
        },
      ],
    });

    const mockJob = {
      name: 'purge-dead-letters',
      data: { olderThanDays: 30 },
    } as Job;

    const result = (await processor(mockJob, { prisma, logger: silentLogger })) as {
      purgedCount: number;
    };

    expect(result.purgedCount).toBe(1);

    const remaining = await prisma.deadLetterJob.findMany({
      where: {
        jobId: { in: ['old-job', 'recent-job'] },
      },
    });
    expect(remaining).toHaveLength(1);
    expect(remaining[0]?.jobId).toBe('recent-job');
  });

  it('purge-expired-sessions removes sessions expired or revoked > N days ago, keeps the rest', async () => {
    // Arrange
    const processor = createMaintenanceProcessor(redis);
    const { user } = await createOwner(prisma);
    const daysAgo = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    const inDays = (days: number) => new Date(Date.now() + days * 24 * 60 * 60 * 1000);
    const session = (tokenHash: string, expiresAt: Date, revokedAt: Date | null = null) => ({
      userId: user.id,
      tokenHash,
      expiresAt,
      revokedAt,
    });
    await prisma.session.createMany({
      data: [
        session('active', inDays(10)),
        session('expired-recently', daysAgo(5)),
        session('expired-long-ago', daysAgo(40)),
        session('revoked-recently', inDays(10), daysAgo(5)),
        session('revoked-long-ago', inDays(10), daysAgo(40)),
      ],
    });
    const job = { name: 'purge-expired-sessions', data: { olderThanDays: 30 } } as Job;

    // Act
    const result = await processor(job, { prisma, logger: silentLogger });

    // Assert
    expect(result).toEqual({ purgedCount: 2 });
    const remaining = await prisma.session.findMany({ select: { tokenHash: true } });
    expect(remaining.map((row) => row.tokenHash).sort()).toEqual([
      'active',
      'expired-recently',
      'revoked-recently',
    ]);
  });

  it('purge-verification-tokens removes tokens used or expired > N days ago, keeps the rest', async () => {
    const processor = createMaintenanceProcessor(redis);
    const { user } = await createOwner(prisma);
    const daysAgo = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    const inHours = (hours: number) => new Date(Date.now() + hours * 60 * 60 * 1000);
    const token = (tokenHash: string, expiresAt: Date, usedAt: Date | null = null) => ({
      userId: user.id,
      purpose: 'EMAIL_VERIFY' as const,
      tokenHash,
      expiresAt,
      usedAt,
    });
    await prisma.verificationToken.createMany({
      data: [
        token('live', inHours(12)),
        token('expired-recently', daysAgo(2)),
        token('expired-long-ago', daysAgo(10)),
        token('used-recently', inHours(12), daysAgo(2)),
        token('used-long-ago', daysAgo(9), daysAgo(10)),
      ],
    });
    const job = { name: 'purge-verification-tokens', data: { olderThanDays: 7 } } as Job;

    const result = await processor(job, { prisma, logger: silentLogger });

    expect(result).toEqual({ purgedCount: 2 });
    const remaining = await prisma.verificationToken.findMany({ select: { tokenHash: true } });
    expect(remaining.map((row) => row.tokenHash).sort()).toEqual([
      'expired-recently',
      'live',
      'used-recently',
    ]);
  });

  it('handles unknown maintenance job names gracefully', async () => {
    const processor = createMaintenanceProcessor(redis);
    const mockJob = { name: 'unrecognized-job', data: {} } as Job;

    const result = await processor(mockJob, { prisma, logger: silentLogger });
    expect(result).toEqual({ status: 'unknown_job' });
  });

  it('email-body-retention runs the retention job (Phase 10 M8)', async () => {
    const run = vi.fn(() => Promise.resolve({ purged: 3 }));
    const processor = createMaintenanceProcessor(redis, { emailRetention: { run } });

    const result = await processor({ name: 'email-body-retention', data: {} } as Job, {
      prisma,
      logger: silentLogger,
    });

    expect(run).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ purged: 3 });
  });

  it('hold-expire and purge-slot-holds run the durable hold jobs (Phase 11 M1)', async () => {
    const expire = vi.fn((hold: { holdId: string; ownerId: string }) =>
      Promise.resolve({ ...hold, version: 2 }),
    );
    const purge = vi.fn(() => Promise.resolve({ purgedCount: 1 }));
    const processor = createMaintenanceProcessor(redis, { holds: { expire, purge } });
    const context = { prisma, logger: silentLogger };
    const payload = {
      holdId: '0b8f3c3e-7a52-4f6e-9a1d-2f6c1d5e8a90',
      ownerId: '6f1c0d1e-4b8a-4c51-9f0e-3f3c2a1b0c9d',
    };

    await processor({ name: 'hold-expire', data: payload } as Job, context);
    await processor({ name: 'purge-slot-holds', data: { olderThanDays: 30 } } as Job, context);

    expect(expire).toHaveBeenCalledWith(payload);
    expect(purge).toHaveBeenCalledWith(30);
  });

  it('poll-reminder, poll-close and poll-reconcile run the poll lifecycle (Phase 11 M5)', async () => {
    const remind = vi.fn(() => Promise.resolve({ reminded: 1 }));
    const close = vi.fn(() => Promise.resolve({ closed: true }));
    const reconcile = vi.fn(() => Promise.resolve({ closed: 0, scheduled: 2 }));
    const processor = createMaintenanceProcessor(redis, { polls: { remind, close, reconcile } });
    const context = { prisma, logger: silentLogger };
    const pollId = '0b8f3c3e-7a52-4f6e-9a1d-2f6c1d5e8a90';

    await processor({ name: 'poll-reminder', data: { pollId } } as Job, context);
    await processor({ name: 'poll-close', data: { pollId } } as Job, context);
    await processor({ name: 'poll-reconcile', data: {} } as Job, context);

    expect(remind).toHaveBeenCalledWith(pollId);
    expect(close).toHaveBeenCalledWith(pollId);
    expect(reconcile).toHaveBeenCalledTimes(1);
  });

  it('retire-one-offs runs the one-off cleanup (Phase 11 M3)', async () => {
    const run = vi.fn(() => Promise.resolve({ retired: 2 }));
    const processor = createMaintenanceProcessor(redis, { oneOffs: { run } });

    const result = await processor({ name: 'retire-one-offs', data: {} } as Job, {
      prisma,
      logger: silentLogger,
    });

    expect(run).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ retired: 2 });
  });

  it('availability-invalidate bumps the host version (the backup of the API bump)', async () => {
    const processor = createMaintenanceProcessor(redis);
    const hostId = '11111111-1111-4111-8111-111111111111';

    const first = await processor({ name: 'availability-invalidate', data: { hostId } } as Job, {
      prisma,
      logger: silentLogger,
    });
    const second = await processor({ name: 'availability-invalidate', data: { hostId } } as Job, {
      prisma,
      logger: silentLogger,
    });

    expect([first, second]).toEqual([
      { hostId, version: 1 },
      { hostId, version: 2 },
    ]);
  });

  it('purge-domain-events deletes only rows published before the cutoff', async () => {
    const processor = createMaintenanceProcessor(redis);
    const day = 24 * 60 * 60 * 1000;
    const aggregateId = '22222222-2222-4222-8222-222222222222';
    await prisma.domainEvent.createMany({
      data: [
        {
          type: 'booking.created',
          aggregateId,
          payload: {},
          publishedAt: new Date(Date.now() - 8 * day),
        },
        {
          type: 'booking.created',
          aggregateId,
          payload: {},
          publishedAt: new Date(Date.now() - 1 * day),
        },
        { type: 'booking.created', aggregateId, payload: {} },
      ],
    });

    const result = await processor(
      { name: 'purge-domain-events', data: { olderThanDays: 7 } } as Job,
      { prisma, logger: silentLogger },
    );

    expect(result).toEqual({ purgedCount: 1 });
    expect(await prisma.domainEvent.count()).toBe(2);
  });
});
