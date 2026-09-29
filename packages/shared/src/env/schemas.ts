import { z } from 'zod';

import {
  booleanString,
  csvUrls,
  httpUrl,
  isHttps,
  logLevel,
  nodeEnv,
  port,
  postgresUrl,
  redisUrl,
} from './parsers';

const DEFAULT_SHUTDOWN_TIMEOUT_MS = 10_000;
const DEFAULT_WORKER_CONCURRENCY = 5;

const shutdownTimeoutMs = z.coerce
  .number()
  .int()
  .min(1_000)
  .max(60_000)
  .default(DEFAULT_SHUTDOWN_TIMEOUT_MS);

export const baseEnvSchema = z.object({
  NODE_ENV: nodeEnv.default('development'),
  LOG_LEVEL: logLevel.default('info'),
  DATABASE_URL: postgresUrl,
  REDIS_URL: redisUrl,
});

export const apiEnvSchema = baseEnvSchema
  .extend({
    API_PORT: port.default(3100),
    API_PUBLIC_URL: httpUrl,
    WEB_PUBLIC_URL: httpUrl,
    CORS_ORIGINS: csvUrls,
    BULL_BOARD_ENABLED: booleanString.default(false),
    SHUTDOWN_TIMEOUT_MS: shutdownTimeoutMs,
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV !== 'production') return;

    for (const key of ['API_PUBLIC_URL', 'WEB_PUBLIC_URL'] as const) {
      if (!isHttps(env[key])) {
        ctx.addIssue({ code: 'custom', path: [key], message: 'Must use https in production' });
      }
    }
    if (!env.CORS_ORIGINS.every(isHttps)) {
      ctx.addIssue({
        code: 'custom',
        path: ['CORS_ORIGINS'],
        message: 'Every origin must use https in production',
      });
    }
    // Phase 2 lifts this once Bull Board sits behind the owner session.
    if (env.BULL_BOARD_ENABLED) {
      ctx.addIssue({
        code: 'custom',
        path: ['BULL_BOARD_ENABLED'],
        message: 'Must be false in production',
      });
    }
  });

export const workerEnvSchema = baseEnvSchema.extend({
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(100).default(DEFAULT_WORKER_CONCURRENCY),
  SHUTDOWN_TIMEOUT_MS: shutdownTimeoutMs,
});

export type BaseEnv = z.infer<typeof baseEnvSchema>;
export type ApiEnv = z.infer<typeof apiEnvSchema>;
export type WorkerEnv = z.infer<typeof workerEnvSchema>;

/**
 * Test harness (packages/testing). By default every run starts its own Testcontainers;
 * these optional overrides point at an existing Postgres/Redis instead (no Docker available).
 */
export const testEnvSchema = z.object({
  TEST_DATABASE_URL: postgresUrl.optional(),
  TEST_REDIS_URL: redisUrl.optional(),
});

export type TestEnv = z.infer<typeof testEnvSchema>;
