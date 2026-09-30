import { createPrismaClient } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';
import type { WorkerEnv } from '@scheduler/shared/env';

export type Database = PrismaClient;

export function createDatabase(env: Pick<WorkerEnv, 'DATABASE_URL' | 'LOG_LEVEL'>): Database {
  return createPrismaClient({
    url: env.DATABASE_URL,
    logQueries: env.LOG_LEVEL === 'trace',
  });
}
