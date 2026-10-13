import type { Clock } from '../../lib/clock';

/** One UPDATE per batch keeps each lock short (D7). */
export const RETENTION_BATCH_SIZE = 1_000;
/** 200 000 messages a night at most; anything left goes on the next run. */
export const MAX_BATCHES_PER_RUN = 200;
const DAY_MS = 86_400_000;

export interface PurgeBatch {
  /** Only messages created before this (epoch ms). */
  createdBefore: number;
  /** Written to `bodyPurgedAt`. */
  purgedAt: number;
  limit: number;
}

export interface EmailRetentionRepository {
  /** Nulls the bodies of up to `limit` settled, not yet purged messages; returns how many. */
  purgeBatch: (batch: PurgeBatch) => Promise<number>;
}

export interface EmailRetentionDeps {
  repository: EmailRetentionRepository;
  /** EMAIL_BODY_RETENTION_DAYS; 0 = purge as soon as a message is settled. */
  retentionDays: number;
  clock: Clock;
  logger: { info(obj: object, msg: string): void; warn(obj: object, msg: string): void };
}

export interface RetentionResult {
  purged: number;
  batches: number;
  retentionDays: number;
  /** False when the batch cap stopped the run early. */
  complete: boolean;
}

/**
 * Phase 10 M8 (D7): the nightly job that drops old HTML/text bodies. Headers, metadata and the
 * timeline stay; the message log shows "content no longer kept" from `bodyPurgedAt`. Messages
 * still in flight (QUEUED, SENDING, DEFERRED) are never touched.
 */
export function createEmailRetention({
  repository,
  retentionDays,
  clock,
  logger,
}: EmailRetentionDeps) {
  return {
    async run(): Promise<RetentionResult> {
      const now = clock.now();
      const batch: PurgeBatch = {
        createdBefore: now - retentionDays * DAY_MS,
        purgedAt: now,
        limit: RETENTION_BATCH_SIZE,
      };
      let purged = 0;
      let batches = 0;
      let complete = false;
      while (batches < MAX_BATCHES_PER_RUN) {
        const count = await repository.purgeBatch(batch);
        batches += 1;
        purged += count;
        if (count > 0) {
          logger.info(
            { event: 'email.retention.batch', batch: batches, purged: count },
            'Purged a batch of email bodies',
          );
        }
        if (count < RETENTION_BATCH_SIZE) {
          complete = true;
          break;
        }
      }
      if (!complete) {
        logger.warn(
          { event: 'email.retention.capped', purged, batches },
          'Email body retention hit its batch cap; the next run continues',
        );
      }
      logger.info(
        { event: 'email.retention.done', purged, batches, retentionDays },
        'Email body retention finished',
      );
      return { purged, batches, retentionDays, complete };
    },
  };
}

export type EmailRetention = ReturnType<typeof createEmailRetention>;
