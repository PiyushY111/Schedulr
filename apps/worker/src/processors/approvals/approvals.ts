import type { ApprovalTarget as RequestTarget } from '@scheduler/jobs';

import type { Clock } from '../../lib/clock';

import type { ApprovalsRepository } from './approvals.repository';

/** One sweep expires at most this many requests; the next run (10 minutes later) takes the rest. */
export const SWEEP_BATCH = 200;

export interface ApprovalJobsDeps {
  repository: ApprovalsRepository;
  clock: Clock;
}

/**
 * Phase 12 M2: unanswered requests expire. The delayed `approval-expire` job does it on time; the
 * `approval-sweep` (every 10 minutes) catches requests whose job Redis lost. Both are idempotent:
 * an expiry is a conditional transition, so a request the owner decided meanwhile is left alone.
 */
export function createApprovalJobs({ repository, clock }: ApprovalJobsDeps) {
  return {
    async expire(target: RequestTarget): Promise<{ status: 'expired' | 'decided' }> {
      return { status: (await repository.expire(target, clock.now())) ? 'expired' : 'decided' };
    },

    async sweep(): Promise<{ expired: number }> {
      const now = clock.now();
      let expired = 0;
      for (const target of await repository.overdue(now, SWEEP_BATCH)) {
        if (await repository.expire(target, now)) expired += 1;
      }
      return { expired };
    },
  };
}

export type ApprovalJobs = ReturnType<typeof createApprovalJobs>;
