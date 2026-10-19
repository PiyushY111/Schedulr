import { decideRequest, overdueRequests } from '@scheduler/db';
import type { RequestTarget } from '@scheduler/db';
import { toDbInstant } from '@scheduler/scheduling';

import type { Database } from '../../lib/db';

/** Phase 12 M2: the worker's only Prisma caller for request expiry. */
export function createApprovalsRepository(prisma: Database) {
  return {
    /** Expires the request if it is still PENDING (writes its `booking.declined` outbox row). */
    expire: async (target: RequestTarget, now: number): Promise<boolean> =>
      (await prisma.$transaction((tx) =>
        decideRequest(tx, target, 'EXPIRED', { now: toDbInstant(now), by: 'system' }),
      )) !== null,

    overdue: (now: number, limit: number) => overdueRequests(prisma, toDbInstant(now), limit),
  };
}

export type ApprovalsRepository = ReturnType<typeof createApprovalsRepository>;
