import type { SuppressionsPage, SuppressionsQuery, SuppressionView } from '@scheduler/shared';

import { ConflictError, NotFoundError } from '../../lib/errors';
import type { Logger } from '../../lib/logger';

import { decodeLogCursor, pageOf } from './cursor';
import type { SuppressionRow, SuppressionsRepository } from './suppressions.repository';

export interface SuppressionsServiceDeps {
  repository: SuppressionsRepository;
  logger: Pick<Logger, 'info'>;
}

const viewOf = (row: SuppressionRow): SuppressionView => ({
  id: row.id,
  email: row.email,
  scope: row.scope,
  reason: row.reason,
  sourceMessageId: row.sourceMessageId,
  createdAt: row.createdAt.toISOString(),
});

/**
 * Phase 10 M6: addresses the system will not mail. Removing one needs a recent sign-in (the
 * route) and is audited on the address's latest message; a spam complaint needs an explicit yes.
 */
export function createSuppressionsService({ repository, logger }: SuppressionsServiceDeps) {
  return {
    async list({ cursor, limit, ...filters }: SuppressionsQuery): Promise<SuppressionsPage> {
      const after = cursor === undefined ? null : decodeLogCursor(cursor);
      const rows = await repository.list({ ...filters, after, limit: limit + 1 });
      const page = pageOf(rows, limit);
      return { items: page.rows.map(viewOf), nextCursor: page.nextCursor };
    },

    async add(email: string): Promise<SuppressionView> {
      const row = await repository.create(email);
      if (row === null) throw new ConflictError('This address is already suppressed');
      return viewOf(row);
    },

    async remove(
      userId: string,
      id: string,
      { confirmComplaint = false }: { confirmComplaint?: boolean | undefined },
    ): Promise<void> {
      const row = await repository.find(id);
      if (row === null) throw new NotFoundError('Suppression not found');
      if (row.reason === 'COMPLAINT' && !confirmComplaint) {
        throw new ConflictError(
          'This person marked your email as spam. Mailing them again can hurt delivery for everyone.',
          { details: { reason: 'complaint_confirmation_required' } },
        );
      }
      await repository.remove(id);
      const latest = await repository.latestMessageTo(row.email);
      if (latest !== null) {
        await repository.appendEvent(latest, 'SUPPRESSION_REMOVED', {
          reason: row.reason,
          scope: row.scope,
          removedBy: userId,
        });
      }
      logger.info(
        {
          event: 'suppression.removed',
          userId,
          email: row.email,
          reason: row.reason,
          scope: row.scope,
        },
        'Suppression removed',
      );
    },
  };
}

export type SuppressionsService = ReturnType<typeof createSuppressionsService>;
