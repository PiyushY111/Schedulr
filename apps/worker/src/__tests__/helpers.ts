import { Queue, QueueEvents } from 'bullmq';
import { Redis } from 'ioredis';
import { pino } from 'pino';
import { inject } from 'vitest';

import { createPrismaClient, type PrismaClient } from '@scheduler/db';
import { defaultJobOptions, QUEUE_PREFIX } from '@scheduler/jobs';

export const silentLogger = pino({ level: 'silent' });

export function getTestPrisma(): PrismaClient {
  return createPrismaClient({ url: inject('databaseUrl') });
}

export function getTestRedis(): Redis {
  return new Redis(inject('redisUrl'), { maxRetriesPerRequest: null });
}

export function createTestRedis(): Redis {
  return new Redis(inject('redisUrl'), { maxRetriesPerRequest: null });
}

export function createTestQueue(name: string, connection: Redis): Queue {
  return new Queue(name, {
    connection,
    prefix: QUEUE_PREFIX,
    defaultJobOptions: {
      ...defaultJobOptions,
      backoff: { type: 'fixed', delay: 10 },
    },
  });
}

export function createTestQueueEvents(name: string, connection: Redis): QueueEvents {
  return new QueueEvents(name, {
    connection,
    prefix: QUEUE_PREFIX,
  });
}

export function waitForJobEvent(
  events: QueueEvents,
  jobId: string,
  event: 'completed' | 'failed',
  timeoutMs = 10000,
): Promise<{ jobId: string; failedReason?: string }> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`Timed out waiting for job ${jobId} to be ${event}`));
    }, timeoutMs);

    const onEvent = (args: { jobId: string; failedReason?: string }) => {
      if (args.jobId === jobId) {
        cleanup();
        resolve(args);
      }
    };

    const cleanup = () => {
      clearTimeout(timer);
      events.off(event, onEvent);
    };

    events.on(event, onEvent);
  });
}
