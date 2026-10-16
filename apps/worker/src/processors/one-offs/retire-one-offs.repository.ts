import { toDbInstant } from '@scheduler/scheduling';

import type { Database } from '../../lib/db';

import type { RetireOneOffsRepository } from './retire-one-offs';

/** Phase 11 M3: the Prisma side of `maintenance:retire-one-offs`. */
export function createRetireOneOffsRepository(prisma: Database): RetireOneOffsRepository {
  return {
    async retireUnused(now) {
      const at = toDbInstant(now);
      const { count } = await prisma.eventType.updateMany({
        where: {
          kind: 'ONE_OFF',
          visibility: 'HIDDEN',
          deletedAt: null,
          bookings: { none: {} },
          // Polls (M4) also use hidden ONE_OFF events; only ones behind a dead link go here.
          singleUseLinks: {
            some: {
              usedAt: null,
              OR: [{ revokedAt: { not: null } }, { expiresAt: { lte: at } }],
            },
          },
        },
        data: { deletedAt: at, active: false },
      });
      return count;
    },
  };
}
