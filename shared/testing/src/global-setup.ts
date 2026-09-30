import type { TestProject } from 'vitest/node';

import { loadEnv, testEnvSchema } from '@scheduler/shared/env';

import { startPostgres, startRedis } from './containers';

// Consumers declare the same keys against their own vitest copy (pnpm may install one per peer set),
// e.g. server/api/src/types/testing.d.ts.
declare module 'vitest' {
  export interface ProvidedContext {
    databaseUrl: string;
    redisUrl: string;
  }
}

/**
 * Vitest globalSetup: one migrated Postgres + one Redis per test run, exposed to tests via
 * `inject('databaseUrl')` / `inject('redisUrl')`. Use with `globalSetup: ['@scheduler/testing/global-setup']`.
 */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const env = loadEnv(testEnvSchema);
  const [postgres, redis] = await Promise.all([startPostgres(env), startRedis(env)]);

  project.provide('databaseUrl', postgres.url);
  project.provide('redisUrl', redis.url);

  return async () => {
    await Promise.all([postgres.stop(), redis.stop()]);
  };
}
