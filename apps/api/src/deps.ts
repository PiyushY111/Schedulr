import type { Queue } from 'bullmq';
import type { Redis } from 'ioredis';

import { createQueue, createRedisConnection, QUEUE_NAMES, QueueName } from '@scheduler/jobs';
import type { ApiEnv } from '@scheduler/shared/env';

import { createDatabase } from './lib/db';
import type { Database } from './lib/db';
import { createLogger } from './lib/logger';
import type { Logger } from './lib/logger';
import type { Closer } from './lib/shutdown';

export interface RuntimeDeps {
  logger: Logger;
  prisma: Database;
  redis: Redis;
  queues: readonly Queue[];
  emailQueue: Queue;
  /** Closed in this order during graceful shutdown. */
  closers: readonly Closer[];
}

export function buildDeps(env: ApiEnv): RuntimeDeps {
  const logger = createLogger(env);
  const prisma = createDatabase(env);
  const redis = createRedisConnection(env.REDIS_URL, 'producer', 'api');
  redis.on('error', (error: Error) => {
    logger.warn({ err: error }, 'Redis connection error');
  });
  const queues = QUEUE_NAMES.map((name) => createQueue(name, redis));
  const emailQueue = queues.find((queue) => queue.name === QueueName.EMAIL);
  if (emailQueue === undefined) throw new Error('The email queue is missing from QUEUE_NAMES');

  return {
    logger,
    prisma,
    redis,
    queues,
    emailQueue,
    closers: [
      { name: 'queues', close: () => Promise.all(queues.map((queue) => queue.close())) },
      { name: 'redis', close: () => redis.quit() },
      { name: 'prisma', close: () => prisma.$disconnect() },
    ],
  };
}
