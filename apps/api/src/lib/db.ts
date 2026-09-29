import { createPrismaClient } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';
import type { ApiEnv } from '@scheduler/shared/env';

/** The only place in apps/api (besides repositories) that touches @scheduler/db. */
export type Database = PrismaClient;

export function createDatabase(env: Pick<ApiEnv, 'DATABASE_URL' | 'LOG_LEVEL'>): Database {
  return createPrismaClient({ url: env.DATABASE_URL, logQueries: env.LOG_LEVEL === 'trace' });
}
