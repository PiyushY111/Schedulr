import { describe, expect, it, inject } from 'vitest';

import { QUEUE_NAMES, WORKER_QUEUE_NAMES } from '@scheduler/jobs';
import { loadEnv, workerEnvSchema } from '@scheduler/shared/env';

import { buildWorkerDeps } from '../deps';
import { createLogger } from '../logger';

describe('buildWorkerDeps & logger', () => {
  it('creates logger in development and test environments', () => {
    const testEnv = loadEnv(workerEnvSchema, {
      NODE_ENV: 'test',
      DATABASE_URL: inject('databaseUrl'),
      REDIS_URL: inject('redisUrl'),
      WORKER_CONCURRENCY: '3',
      SHUTDOWN_TIMEOUT_MS: '5000',
    });

    const devEnv = loadEnv(workerEnvSchema, {
      NODE_ENV: 'development',
      DATABASE_URL: inject('databaseUrl'),
      REDIS_URL: inject('redisUrl'),
      WORKER_CONCURRENCY: '3',
      SHUTDOWN_TIMEOUT_MS: '5000',
    });

    expect(createLogger(testEnv)).toBeDefined();
    expect(createLogger(devEnv)).toBeDefined();
  });

  it('builds producers for every queue, workers for its own, and registers schedulers', async () => {
    const env = loadEnv(workerEnvSchema, {
      NODE_ENV: 'test',
      DATABASE_URL: inject('databaseUrl'),
      REDIS_URL: inject('redisUrl'),
      WORKER_CONCURRENCY: '3',
      SHUTDOWN_TIMEOUT_MS: '5000',
    });

    const deps = buildWorkerDeps(env);

    // email-delivery belongs to server/mailer.
    expect([...deps.workers.keys()].sort()).toEqual([...WORKER_QUEUE_NAMES].sort());
    expect(deps.queues.size).toBe(QUEUE_NAMES.length);

    for (const name of QUEUE_NAMES) {
      expect(deps.queues.has(name)).toBe(true);
    }

    expect(deps.closers).toHaveLength(4);
    expect(deps.closers.map((c) => c.name)).toEqual(['workers', 'queues', 'redis', 'prisma']);

    // Test error listeners on Redis instances
    deps.redisWorker.emit('error', new Error('worker redis error'));
    deps.redisProducer.emit('error', new Error('producer redis error'));

    // Test startSchedulers
    await deps.startSchedulers();

    // Clean up via closers
    for (const closer of deps.closers) {
      await closer.close();
    }
  });

  it('connects Redis and Postgres at startup even though BullMQ already started connecting', async () => {
    const env = loadEnv(workerEnvSchema, {
      NODE_ENV: 'test',
      DATABASE_URL: inject('databaseUrl'),
      REDIS_URL: inject('redisUrl'),
    });
    const deps = buildWorkerDeps(env);

    await deps.connect(5000);

    expect(deps.redisWorker.status).toBe('ready');
    expect(deps.redisProducer.status).toBe('ready');

    for (const closer of deps.closers) {
      await closer.close();
    }
  });

  it('throws if startSchedulers is called without maintenance queue', async () => {
    const env = loadEnv(workerEnvSchema, {
      NODE_ENV: 'test',
      DATABASE_URL: inject('databaseUrl'),
      REDIS_URL: inject('redisUrl'),
    });

    const deps = buildWorkerDeps(env);
    deps.queues.clear();

    await expect(deps.startSchedulers()).rejects.toThrow('Maintenance queue not initialized');

    for (const closer of deps.closers) {
      await closer.close();
    }
  });
});
