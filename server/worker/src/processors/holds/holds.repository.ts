import { toDbInstant } from '@scheduler/scheduling';

import type { Database } from '../../lib/db';

import type { HoldJobsRepository } from './holds';

/** Phase 11 M1: the Prisma side of `maintenance:purge-slot-holds`. */
export function createHoldJobsRepository(prisma: Database): HoldJobsRepository {
  return {
    async purgeEndedBefore(cutoff) {
      const before = toDbInstant(cutoff);
      const { count } = await prisma.slotHold.deleteMany({
        where: { OR: [{ releasedAt: { lt: before } }, { expiresAt: { lt: before } }] },
      });
      return count;
    },
  };
}
