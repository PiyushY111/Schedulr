import { Prisma } from '@scheduler/db';
import type { SuppressionReasonValue } from '@scheduler/shared';

import type { Database } from '../../lib/db';

import type { LogCursor } from './cursor';
import { dbInstant } from './messages.repository';

export interface SuppressionRow {
  id: string;
  email: string;
  scope: 'ALL' | 'REMINDER';
  reason: SuppressionReasonValue;
  sourceMessageId: string | null;
  createdAt: Date;
}

export interface SuppressionsRepository {
  list: (query: {
    q?: string | undefined;
    reason?: SuppressionReasonValue | undefined;
    after: LogCursor | null;
    limit: number;
  }) => Promise<SuppressionRow[]>;
  /** Null when the address is already suppressed for all mail. */
  create: (email: string) => Promise<SuppressionRow | null>;
  find: (id: string) => Promise<SuppressionRow | null>;
  remove: (id: string) => Promise<void>;
  /** The newest message to the address (the audit entry goes on its timeline). */
  latestMessageTo: (email: string) => Promise<string | null>;
  appendEvent: (messageId: string, type: 'SUPPRESSION_REMOVED', detail: object) => Promise<void>;
}

const select = {
  id: true,
  email: true,
  scope: true,
  reason: true,
  sourceMessageId: true,
  createdAt: true,
} as const;

const isUniqueViolation = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';

/** Phase 10 M6: suppressions as the owner manages them (the only Prisma caller here). */
export function createSuppressionsRepository(prisma: Database): SuppressionsRepository {
  return {
    list: ({ q, reason, after, limit }) =>
      prisma.suppression.findMany({
        where: {
          ...(q === undefined ? {} : { email: { contains: q, mode: 'insensitive' } }),
          ...(reason === undefined ? {} : { reason }),
          ...(after === null
            ? {}
            : {
                OR: [
                  { createdAt: { lt: dbInstant(after.createdAt) } },
                  { createdAt: dbInstant(after.createdAt), id: { lt: after.id } },
                ],
              }),
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit,
        select,
      }),

    async create(email) {
      try {
        return await prisma.suppression.create({
          data: { email, scope: 'ALL', reason: 'MANUAL', detail: { addedBy: 'owner' } },
          select,
        });
      } catch (error) {
        if (isUniqueViolation(error)) return null;
        throw error;
      }
    },

    find: (id) => prisma.suppression.findUnique({ where: { id }, select }),

    async remove(id) {
      await prisma.suppression.deleteMany({ where: { id } });
    },

    async latestMessageTo(email) {
      const row = await prisma.emailMessage.findFirst({
        where: { toEmail: email },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: { id: true },
      });
      return row?.id ?? null;
    },

    async appendEvent(messageId, type, detail) {
      await prisma.emailEvent.create({
        data: { messageId, type, detail: detail },
      });
    },
  };
}
