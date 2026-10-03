import type { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, inject, vi } from 'vitest';
import type { Mock } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';
import { createQueue, QueueName } from '@scheduler/jobs';
import type { EmailQueueLike } from '@scheduler/jobs';
import { truncateAll } from '@scheduler/testing';

import type { EmailStore, EngineLogger } from '../ports';
import { createEmailQueue } from '../queue';
import { createPrismaEmailStore } from '../store/prisma-email-store';

export interface Harness {
  prisma: PrismaClient;
  redis: Redis;
  bullQueue: Queue;
  store: EmailStore;
  logger: { info: Mock<EngineLogger['info']>; error: Mock<EngineLogger['error']> };
  queue: ReturnType<typeof createEmailQueue>;
}

/** Real Postgres + Redis (Testcontainers), emptied before each test. */
export function useHarness(): Harness {
  const harness = {} as Harness;

  beforeAll(() => {
    harness.prisma = createPrismaClient({ url: inject('databaseUrl') });
    harness.redis = new Redis(inject('redisUrl'), { maxRetriesPerRequest: null });
    harness.bullQueue = createQueue(QueueName.EMAIL_DELIVERY, harness.redis);
    harness.store = createPrismaEmailStore(harness.prisma);
    harness.queue = createEmailQueue(harness.bullQueue as unknown as EmailQueueLike);
  });

  afterAll(async () => {
    await harness.bullQueue.close();
    await harness.redis.quit();
    await harness.prisma.$disconnect();
  });

  beforeEach(async () => {
    await truncateAll(harness.prisma);
    await harness.redis.flushdb();
    harness.logger = { info: vi.fn<EngineLogger['info']>(), error: vi.fn<EngineLogger['error']>() };
  });

  return harness;
}
