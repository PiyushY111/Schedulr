import type { Queue, Worker } from 'bullmq';
import type { Redis } from 'ioredis';

import {
  createQueue,
  createRedisConnection,
  QUEUE_NAMES,
  QueueName,
  waitForRedis,
} from '@scheduler/jobs';
import type { WorkerEnv } from '@scheduler/shared/env';

import { createDatabase, type Database } from './lib/db';
import { createLogger, type Logger } from './logger';
import { createMailer } from './mail/mailer';
import {
  calendarSyncProcessor,
  calendarWriteProcessor,
  createMaintenanceProcessor,
  createEmailProcessor,
  remindersProcessor,
} from './processors';
import { registerSchedulers } from './schedulers/register';
import type { Closer } from './shutdown';
import { createWorker, type JobProcessor } from './worker-factory';

export interface WorkerRuntimeDeps {
  env: WorkerEnv;
  logger: Logger;
  prisma: Database;
  redisWorker: Redis;
  redisProducer: Redis;
  queues: Map<QueueName, Queue>;
  workers: Map<QueueName, Worker>;
  closers: readonly Closer[];
  /** Fails if Redis or Postgres is unreachable. BullMQ may already be connecting the Redis clients. */
  connect(timeoutMs: number): Promise<void>;
  startSchedulers(): Promise<void>;
}

export function buildWorkerDeps(env: WorkerEnv): WorkerRuntimeDeps {
  const logger = createLogger(env);
  const prisma = createDatabase(env);

  const redisWorker = createRedisConnection(env.REDIS_URL, 'worker', 'worker');
  const redisProducer = createRedisConnection(env.REDIS_URL, 'producer', 'worker-schedulers');

  redisWorker.on('error', (err: Error) => {
    logger.warn({ err }, 'Worker Redis connection error');
  });

  redisProducer.on('error', (err: Error) => {
    logger.warn({ err }, 'Producer Redis connection error');
  });

  const queues = new Map<QueueName, Queue>();
  for (const name of QUEUE_NAMES) {
    queues.set(name, createQueue(name, redisProducer));
  }

  const processorMap: Record<QueueName, JobProcessor> = {
    [QueueName.EMAIL]: createEmailProcessor(createMailer(env)),
    [QueueName.REMINDERS]: remindersProcessor,
    [QueueName.CALENDAR_SYNC]: calendarSyncProcessor,
    [QueueName.CALENDAR_WRITE]: calendarWriteProcessor,
    [QueueName.MAINTENANCE]: createMaintenanceProcessor(redisProducer),
  };

  const workers = new Map<QueueName, Worker>();
  for (const name of QUEUE_NAMES) {
    const processor = processorMap[name];
    const worker = createWorker(name, processor, {
      connection: redisWorker,
      logger,
      prisma,
      concurrency: env.WORKER_CONCURRENCY,
    });
    workers.set(name, worker);
  }

  const connect = async (timeoutMs: number) => {
    await Promise.all([
      waitForRedis(redisWorker, timeoutMs),
      waitForRedis(redisProducer, timeoutMs),
      prisma.$connect(),
    ]);
  };

  const startSchedulers = async () => {
    const maintenanceQueue = queues.get(QueueName.MAINTENANCE);
    if (!maintenanceQueue) {
      throw new Error('Maintenance queue not initialized');
    }
    await registerSchedulers(maintenanceQueue, logger);
  };

  const closeRedis = async (client: Redis) => {
    if (client.status === 'ready') {
      try {
        await client.quit();
      } catch {
        client.disconnect();
      }
    } else {
      client.disconnect();
    }
  };

  return {
    env,
    logger,
    prisma,
    redisWorker,
    redisProducer,
    queues,
    workers,
    closers: [
      {
        name: 'workers',
        close: () => Promise.all(Array.from(workers.values()).map((w) => w.close())),
      },
      {
        name: 'queues',
        close: () => Promise.all(Array.from(queues.values()).map((q) => q.close())),
      },
      {
        name: 'redis',
        close: () => Promise.all([closeRedis(redisWorker), closeRedis(redisProducer)]),
      },
      {
        name: 'prisma',
        close: () => prisma.$disconnect(),
      },
    ],
    connect,
    startSchedulers,
  };
}
