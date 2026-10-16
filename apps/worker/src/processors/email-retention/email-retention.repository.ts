import { Prisma } from '@scheduler/db';
import { toDbInstant } from '@scheduler/scheduling';

import type { Database } from '../../lib/db';

import type { EmailRetentionRepository, PurgeBatch } from './email-retention';

/**
 * One batch of the body purge. Settled messages only: a message still QUEUED, SENDING or DEFERRED
 * needs its body to be delivered. SKIP LOCKED lets a concurrent mailer transition win; `updated_at`
 * is left alone (it times the stuck-SENDING sweep, and the status does not change).
 */
export const purgeBatchQuery = ({ createdBefore, purgedAt, limit }: PurgeBatch): Prisma.Sql =>
  Prisma.sql`
    UPDATE email_messages
    SET html_body = NULL, text_body = NULL, body_purged_at = ${toDbInstant(purgedAt)}
    WHERE id IN (
      SELECT id FROM email_messages
      WHERE created_at < ${toDbInstant(createdBefore)}
        AND body_purged_at IS NULL
        AND status NOT IN ('QUEUED', 'SENDING', 'DEFERRED')
      ORDER BY created_at
      LIMIT ${limit}
      FOR UPDATE SKIP LOCKED
    )`;

/** Phase 10 M8 (D7): the Prisma side of the nightly body retention. */
export function createEmailRetentionRepository(prisma: Database): EmailRetentionRepository {
  return {
    purgeBatch: (batch) => prisma.$executeRaw(purgeBatchQuery(batch)),
  };
}
