import type { Job } from 'bullmq';
import type { Redis } from 'ioredis';

import { invalidateAvailability } from '@scheduler/cache';

import type { JobProcessor, WorkerContext } from '../worker-factory';

import type { ApprovalJobs } from './approvals/approvals';
import type { HoldJobs } from './holds/holds';
import type { PollLifecycle } from './polls/poll-lifecycle';
import type { WaitlistJobs } from './waitlist/waitlist';

export const HEARTBEAT_KEY = 'worker:heartbeat';
export const HEARTBEAT_TTL_SECONDS = 600; // 10 minutes
const DAY_MS = 24 * 60 * 60 * 1000;

export interface MaintenanceJobs {
  /** Phase 9 M6: next year's public holidays for owners with a country. */
  holidaysYearly?: () => Promise<unknown>;
  /** Phase 10 M5: the owner's daily agenda / weekly summary, and their schedulers' reconcile. */
  digests?: {
    agenda: (userId: string) => Promise<unknown>;
    weekly: (userId: string) => Promise<unknown>;
    reconcile: () => Promise<unknown>;
  };
  /** Phase 10 M7: the 15-minute stats rollup and alert evaluation. */
  emailStats?: { rollup: () => Promise<unknown> };
  /** Phase 10 M8: the nightly email body retention. */
  emailRetention?: { run: () => Promise<unknown> };
  /** Phase 11 M1: durable hold expiry (cache bump) and the daily purge. */
  holds?: Pick<HoldJobs, 'expire' | 'purge'>;
  /** Phase 11 M3: retire the hidden events of unused, dead one-off links. */
  oneOffs?: { run: () => Promise<unknown> };
  /** Phase 11 M5: poll reminders, closes and their reconcile. */
  polls?: Pick<PollLifecycle, 'remind' | 'close' | 'reconcile'>;
  /** Phase 12 M2: a request's expiry job and the 10-minute sweep. */
  approvals?: ApprovalJobs;
  /** Phase 13 M6: waitlist offers, their expiry, the 5-minute sweep and the "joined" email. */
  waitlist?: WaitlistJobs;
}

export function createMaintenanceProcessor(redis: Redis, jobs: MaintenanceJobs = {}): JobProcessor {
  return async (job: Job, context: WorkerContext) => {
    if (job.name === 'heartbeat') {
      const timestamp = new Date().toISOString();
      await redis.set(HEARTBEAT_KEY, timestamp, 'EX', HEARTBEAT_TTL_SECONDS);
      context.logger.debug({ timestamp }, 'Worker heartbeat recorded');
      return { timestamp };
    }

    if (job.name === 'purge-dead-letters') {
      const { olderThanDays } = (job.data ?? {}) as { olderThanDays?: number };
      const days = typeof olderThanDays === 'number' ? olderThanDays : 30;
      const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

      const result = await context.prisma.deadLetterJob.deleteMany({
        where: {
          failedAt: {
            lt: cutoff,
          },
        },
      });

      context.logger.info(
        { purgedCount: result.count, cutoff: cutoff.toISOString(), olderThanDays: days },
        'Purged expired dead-letter jobs',
      );
      return { purgedCount: result.count };
    }

    if (job.name === 'purge-expired-sessions') {
      const { olderThanDays } = job.data as { olderThanDays: number };
      const cutoff = new Date(Date.now() - olderThanDays * DAY_MS);

      const result = await context.prisma.session.deleteMany({
        where: { OR: [{ expiresAt: { lt: cutoff } }, { revokedAt: { lt: cutoff } }] },
      });

      context.logger.info(
        { purgedCount: result.count, cutoff: cutoff.toISOString(), olderThanDays },
        'Purged expired and revoked sessions',
      );
      return { purgedCount: result.count };
    }

    if (job.name === 'purge-verification-tokens') {
      const { olderThanDays } = job.data as { olderThanDays: number };
      const cutoff = new Date(Date.now() - olderThanDays * DAY_MS);

      const result = await context.prisma.verificationToken.deleteMany({
        where: { OR: [{ usedAt: { lt: cutoff } }, { expiresAt: { lt: cutoff } }] },
      });

      context.logger.info(
        { purgedCount: result.count, cutoff: cutoff.toISOString(), olderThanDays },
        'Purged used and expired verification tokens',
      );
      return { purgedCount: result.count };
    }

    if (job.name === 'availability-invalidate') {
      const { hostId } = job.data as { hostId: string };
      const version = await invalidateAvailability(redis, hostId);
      return { hostId, version };
    }

    if (job.name === 'purge-domain-events') {
      const { olderThanDays } = job.data as { olderThanDays: number };
      const cutoff = new Date(Date.now() - olderThanDays * DAY_MS);
      const result = await context.prisma.domainEvent.deleteMany({
        where: { publishedAt: { lt: cutoff } },
      });
      context.logger.info(
        { purgedCount: result.count, olderThanDays },
        'Purged published domain events',
      );
      return { purgedCount: result.count };
    }

    if (job.name === 'holidays-yearly' && jobs.holidaysYearly !== undefined) {
      return jobs.holidaysYearly();
    }

    if (job.name === 'email-stats-rollup' && jobs.emailStats !== undefined) {
      return jobs.emailStats.rollup();
    }

    if (job.name === 'email-body-retention' && jobs.emailRetention !== undefined) {
      return jobs.emailRetention.run();
    }

    if (jobs.polls !== undefined) {
      const { pollId } = (job.data ?? {}) as { pollId?: string };
      if (job.name === 'poll-reminder' && pollId !== undefined) return jobs.polls.remind(pollId);
      if (job.name === 'poll-close' && pollId !== undefined) return jobs.polls.close(pollId);
      if (job.name === 'poll-reconcile') return jobs.polls.reconcile();
    }

    if (jobs.waitlist !== undefined) {
      switch (job.name) {
        case 'waitlist-offer':
          return jobs.waitlist.offer(
            job.data as { eventTypeId: string; slotStartUtc: number; entryId?: string },
          );
        case 'waitlist-expire':
          return jobs.waitlist.expire(job.data as { entryId: string });
        case 'waitlist-sweep':
          return jobs.waitlist.sweep();
        case 'waitlist-joined':
          return jobs.waitlist.joined(job.data as { entryId: string; leave: string });
        default:
          break;
      }
    }

    if (jobs.approvals !== undefined) {
      if (job.name === 'approval-expire') {
        return jobs.approvals.expire(job.data as { bookingId: string; attendeeId?: string });
      }
      if (job.name === 'approval-sweep') return jobs.approvals.sweep();
    }

    if (job.name === 'retire-one-offs' && jobs.oneOffs !== undefined) {
      return jobs.oneOffs.run();
    }

    if (jobs.holds !== undefined) {
      if (job.name === 'hold-expire') {
        return jobs.holds.expire(job.data as { holdId: string; ownerId: string });
      }
      if (job.name === 'purge-slot-holds') {
        return jobs.holds.purge((job.data as { olderThanDays: number }).olderThanDays);
      }
    }

    if (jobs.digests !== undefined) {
      const { userId } = (job.data ?? {}) as { userId?: string };
      if (job.name === 'digest-agenda' && userId !== undefined) return jobs.digests.agenda(userId);
      if (job.name === 'digest-weekly' && userId !== undefined) return jobs.digests.weekly(userId);
      if (job.name === 'digest-reconcile') return jobs.digests.reconcile();
    }

    context.logger.warn({ jobName: job.name }, 'Unknown maintenance job name received');
    return { status: 'unknown_job' };
  };
}
