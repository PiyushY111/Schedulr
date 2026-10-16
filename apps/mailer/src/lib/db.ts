import { createPrismaClient } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';
import type { MailerEnv } from '@scheduler/shared/env';

export type Database = PrismaClient;

export function createDatabase(env: Pick<MailerEnv, 'DATABASE_URL' | 'LOG_LEVEL'>): Database {
  return createPrismaClient({ url: env.DATABASE_URL, logQueries: env.LOG_LEVEL === 'trace' });
}
