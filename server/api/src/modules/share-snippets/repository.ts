import type { Prisma } from '@scheduler/db';
import { fromDbInstant, toDbInstant } from '@scheduler/scheduling';
import type { EpochMs } from '@scheduler/scheduling';

import type { Database } from '../../lib/db';
import { translateDbError } from '../../lib/db-errors';
import type { Logger } from '../../lib/logger';

export interface ShareSnippetRecord {
  id: string;
  ownerId: string;
  eventTypeId: string;
  /** The stored `[{ startUtc, endUtc, durationMin }]` (3–5), validated by M6's schema on read. */
  slots: Prisma.JsonValue;
  timeZone: string;
  holdUntil: EpochMs | null;
  expiresAt: EpochMs;
  bookingId: string | null;
  revokedAt: EpochMs | null;
  createdAt: EpochMs;
}

export interface NewShareSnippet {
  ownerId: string;
  eventTypeId: string;
  slots: Prisma.InputJsonValue;
  timeZone: string;
  holdUntil: EpochMs | null;
  expiresAt: EpochMs;
}

const SNIPPET_SELECT = {
  id: true,
  ownerId: true,
  eventTypeId: true,
  slots: true,
  timeZone: true,
  holdUntil: true,
  expiresAt: true,
  bookingId: true,
  revokedAt: true,
  createdAt: true,
} as const satisfies Prisma.ShareSnippetSelect;

type SnippetRow = Prisma.ShareSnippetGetPayload<{ select: typeof SNIPPET_SELECT }>;

const toRecord = ({
  holdUntil,
  expiresAt,
  revokedAt,
  createdAt,
  ...row
}: SnippetRow): ShareSnippetRecord => ({
  ...row,
  holdUntil: holdUntil === null ? null : fromDbInstant(holdUntil),
  expiresAt: fromDbInstant(expiresAt),
  revokedAt: revokedAt === null ? null : fromDbInstant(revokedAt),
  createdAt: fromDbInstant(createdAt),
});

const LIST_LIMIT = 200;

/** The only Prisma caller for shared-availability snippets (Phase 11 M0). */
export function createShareSnippetRepository(prisma: Database, logger?: Logger) {
  return {
    async create({
      holdUntil,
      expiresAt,
      ...snippet
    }: NewShareSnippet): Promise<ShareSnippetRecord> {
      try {
        const row = await prisma.shareSnippet.create({
          data: {
            ...snippet,
            holdUntil: holdUntil === null ? null : toDbInstant(holdUntil),
            expiresAt: toDbInstant(expiresAt),
          },
          select: SNIPPET_SELECT,
        });
        return toRecord(row);
      } catch (error) {
        throw translateDbError(error, logger);
      }
    },

    /** By id alone: `/q/:token` links are signed, the signature names the snippet. */
    async findById(id: string): Promise<ShareSnippetRecord | null> {
      const row = await prisma.shareSnippet.findUnique({ where: { id }, select: SNIPPET_SELECT });
      return row === null ? null : toRecord(row);
    },

    async list(ownerId: string): Promise<ShareSnippetRecord[]> {
      const rows = await prisma.shareSnippet.findMany({
        where: { ownerId },
        select: SNIPPET_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: LIST_LIMIT,
      });
      return rows.map(toRecord);
    },

    /** @returns false when unknown, another owner's, or already revoked. */
    async revoke(ownerId: string, id: string, now: EpochMs): Promise<boolean> {
      const { count } = await prisma.shareSnippet.updateMany({
        where: { id, ownerId, revokedAt: null },
        data: { revokedAt: toDbInstant(now) },
      });
      return count > 0;
    },
  };
}

export type ShareSnippetRepository = ReturnType<typeof createShareSnippetRepository>;
