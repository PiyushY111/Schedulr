import { createPrismaClient } from '@scheduler/db';
import type { Prisma, PrismaClient } from '@scheduler/db';
import type { ApiEnv } from '@scheduler/shared/env';

/** The only place in server/api (besides repositories) that touches @scheduler/db. */
export type Database = PrismaClient;

export function createDatabase(env: Pick<ApiEnv, 'DATABASE_URL' | 'LOG_LEVEL'>): Database {
  return createPrismaClient({ url: env.DATABASE_URL, logQueries: env.LOG_LEVEL === 'trace' });
}

/**
 * Serialises an owner's structural writes (defaults, positions, reorders) inside a transaction by
 * locking their user row until it commits. NO KEY UPDATE, so inserts that reference the user
 * (sessions, later bookings) are not blocked.
 */
export async function lockOwner(tx: Prisma.TransactionClient, ownerId: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM users WHERE id = ${ownerId}::uuid FOR NO KEY UPDATE`;
}
