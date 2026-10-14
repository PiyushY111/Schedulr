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

/**
 * The per-host booking lock (`pg_advisory_xact_lock(hashtext('booking:' || hostId))`), held until
 * the transaction ends. The one serialisation point for bookings, reschedules and (Phase 11)
 * durable holds: every writer of an owner's booked or held time takes this same key.
 */
export async function lockHost(tx: Prisma.TransactionClient, hostId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('booking:' || ${hostId}))`;
}
