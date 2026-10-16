import { PostgreSqlContainer } from '@testcontainers/postgresql';
import { RedisContainer } from '@testcontainers/redis';

import { runMigrations } from '@scheduler/db';
import type { TestEnv } from '@scheduler/shared/env';

// Same images as infra/compose/docker-compose.dev.yml.
const POSTGRES_IMAGE = 'postgres:16.15-alpine';
const REDIS_IMAGE = 'redis:7.4-alpine';

export interface TestService {
  url: string;
  stop: () => Promise<void>;
}

const notOwned = (url: string): TestService => ({ url, stop: () => Promise.resolve() });

async function startContainer<T>(label: string, start: () => Promise<T>): Promise<T> {
  try {
    return await start();
  } catch (cause) {
    throw new Error(
      `Could not start the test ${label} container. Is Docker running? ` +
        'Without Docker, set TEST_DATABASE_URL and TEST_REDIS_URL and run packages one at a time.',
      { cause },
    );
  }
}

/** A migrated Postgres for one test run: its own container, or TEST_DATABASE_URL if set. */
export async function startPostgres(env: TestEnv): Promise<TestService> {
  if (env.TEST_DATABASE_URL !== undefined) {
    await runMigrations(env.TEST_DATABASE_URL);
    return notOwned(env.TEST_DATABASE_URL);
  }

  const container = await startContainer('Postgres', () =>
    new PostgreSqlContainer(POSTGRES_IMAGE)
      .withDatabase('scheduler_test')
      .withUsername('scheduler')
      .withPassword('scheduler')
      .start(),
  );
  const url = container.getConnectionUri();
  await runMigrations(url);
  return {
    url,
    stop: async () => {
      await container.stop();
    },
  };
}

/** A Redis for one test run: its own container, or TEST_REDIS_URL if set. */
export async function startRedis(env: TestEnv): Promise<TestService> {
  if (env.TEST_REDIS_URL !== undefined) return notOwned(env.TEST_REDIS_URL);

  const container = await startContainer('Redis', () => new RedisContainer(REDIS_IMAGE).start());
  return {
    url: container.getConnectionUrl(),
    stop: async () => {
      await container.stop();
    },
  };
}
