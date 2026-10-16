import type { TestProject } from 'vitest/node';

import { loadEnv, testEnvSchema } from '@scheduler/shared/env';

import { startRedis } from './containers';
import './global-setup';

/**
 * Vitest globalSetup for suites that need only Redis (e.g. `packages/cache`): one container, no
 * Postgres. Provides `inject('redisUrl')`. Use `globalSetup: ['@scheduler/testing/redis-setup']`.
 */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const redis = await startRedis(loadEnv(testEnvSchema));
  project.provide('redisUrl', redis.url);
  return () => redis.stop();
}
