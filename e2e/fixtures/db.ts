import { createPrismaClient } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';

import { E2E } from '../env.ts';

/**
 * Phase 13 M7: reads of this stack's database for assertions the pages do not show (who a
 * round-robin booking went to, whether a booking was linked to its routing submission).
 */
export async function withDb<T>(work: (prisma: PrismaClient) => Promise<T>): Promise<T> {
  const prisma = createPrismaClient({ url: E2E.databaseUrl });
  try {
    return await work(prisma);
  } finally {
    await prisma.$disconnect();
  }
}
