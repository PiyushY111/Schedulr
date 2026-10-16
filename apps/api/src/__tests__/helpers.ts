import type { Queue } from 'bullmq';
import express from 'express';
import type { Express, RequestHandler } from 'express';
import type { Redis } from 'ioredis';
import { pino } from 'pino';

import type { PrismaClient } from '@scheduler/db';
import { apiEnvSchema, loadEnv } from '@scheduler/shared/env';
import type { ApiEnv } from '@scheduler/shared/env';

import { createApp } from '../app';
import type { AppDeps } from '../app';
import { errorHandler } from '../middleware/error-handler';
import { notFound } from '../middleware/not-found';
import { requestId } from '../middleware/request-id';

export const silentLogger = pino({ level: 'silent' });

export function testEnv(overrides: Record<string, string> = {}): ApiEnv {
  return loadEnv(apiEnvSchema, {
    NODE_ENV: 'test',
    DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
    REDIS_URL: 'redis://localhost:6390',
    API_PUBLIC_URL: 'http://localhost:3000',
    WEB_PUBLIC_URL: 'http://localhost:5173',
    CORS_ORIGINS: 'http://localhost:5173',
    // Cheap hashing keeps the auth suites fast; parameters are covered in lib/__tests__/password.
    ARGON2_MEMORY_KIB: '1024',
    ...overrides,
  });
}

/** Deps whose I/O always succeeds; override pieces per test. */
export function stubDeps(overrides: Partial<AppDeps> = {}): AppDeps {
  return {
    env: testEnv(),
    logger: silentLogger,
    prisma: { $queryRaw: () => Promise.resolve([{ '?column?': 1 }]) } as unknown as PrismaClient,
    redis: { ping: () => Promise.resolve('PONG') } as unknown as Redis,
    queues: [] as Queue[],
    // Enqueues go nowhere; tests that inspect jobs pass a real email queue.
    emailQueue: { name: 'email', add: () => Promise.resolve(undefined) } as unknown as Queue,
    lifecycle: { isShuttingDown: () => false },
    ...overrides,
  };
}

export const appWith = (overrides: Partial<AppDeps> = {}): Express =>
  createApp(stubDeps(overrides));

/** A bare app with only the request-id + error middleware, for testing a handler that throws. */
export function appThrowing(handler: RequestHandler, path = '/boom'): Express {
  const app = express();
  app.use(requestId());
  app.use(express.json({ limit: '100kb' }));
  app.post(path, handler);
  app.get(path, handler);
  app.use(notFound);
  app.use(errorHandler(silentLogger));
  return app;
}
