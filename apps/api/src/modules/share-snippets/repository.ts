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
  /** The stored `[{ startUtc, endUtc, durationMin }]` (3–5), validated by the service on read. */
  slots: Prisma.JsonValue;
  timeZone: string;
  holdUntil: EpochMs | null;
  expiresAt: EpochMs;
  bookingId: string | null;
  revokedAt: EpochMs | null;
  createdAt: EpochMs;
}

/** A snippet with what its pages and links need: the event, its owner, the booking it made. */
export interface SnippetWithContext extends ShareSnippetRecord {
  eventTitle: string;
  eventSlug: string;
  /** Active and not deleted: the event can still be booked. */
  eventLive: boolean;
  ownerUsername: string;
  bookingUid: string | null;
}

export interface NewShareSnippet {
  id: string;
  ownerId: string;
  eventTypeId: string;
  slots: Prisma.InputJsonValue;
  timeZone: string;
  holdUntil: EpochMs | null;
  expiresAt: EpochMs;
}

/** An event the owner may share times of (active, not deleted, not a hidden one-off/poll event). */
export interface ShareableEvent {
  id: string;
  title: string;
  slug: string;
  ownerUsername: string;
}

export interface SnippetListFilter {
  after?: { createdAt: EpochMs; id: string } | undefined;
  limit: number;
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
  eventType: { select: { title: true, slug: true, active: true, deletedAt: true } },
  owner: { select: { username: true } },
  booking: { select: { uid: true } },
} as const satisfies Prisma.ShareSnippetSelect;

type SnippetRow = Prisma.ShareSnippetGetPayload<{ select: typeof SNIPPET_SELECT }>;

const instantOrNull = (value: Date | null) => (value === null ? null : fromDbInstant(value));

const toContext = ({
  eventType,
  owner,
  booking,
  holdUntil,
  expiresAt,
  revokedAt,
  createdAt,
  ...row
}: SnippetRow): SnippetWithContext => ({
  ...row,
  holdUntil: instantOrNull(holdUntil),
  expiresAt: fromDbInstant(expiresAt),
  revokedAt: instantOrNull(revokedAt),
  createdAt: fromDbInstant(createdAt),
  eventTitle: eventType.title,
  eventSlug: eventType.slug,
  eventLive: eventType.active && eventType.deletedAt === null,
  ownerUsername: owner.username,
  bookingUid: booking?.uid ?? null,
});

/** The only Prisma caller for shared-availability snippets (Phase 11 M0/M6). */
export function createShareSnippetRepository(prisma: Database, logger?: Logger) {
  return {
    async findShareableEvent(ownerId: string, eventTypeId: string): Promise<ShareableEvent | null> {
      const row = await prisma.eventType.findFirst({
        where: {
          id: eventTypeId,
          ownerId,
          active: true,
          deletedAt: null,
          visibility: { not: 'HIDDEN' },
        },
        select: { id: true, title: true, slug: true, owner: { select: { username: true } } },
      });
      return row === null
        ? null
        : { id: row.id, title: row.title, slug: row.slug, ownerUsername: row.owner.username };
    },

    async create({
      holdUntil,
      expiresAt,
      ...snippet
    }: NewShareSnippet): Promise<SnippetWithContext> {
      try {
        const row = await prisma.shareSnippet.create({
          data: {
            ...snippet,
            holdUntil: holdUntil === null ? null : toDbInstant(holdUntil),
            expiresAt: toDbInstant(expiresAt),
          },
          select: SNIPPET_SELECT,
        });
        return toContext(row);
      } catch (error) {
        throw translateDbError(error, logger);
      }
    },

    /** Undoes a create whose times turned out not to be free (nothing references it yet). */
    async discard(ownerId: string, id: string): Promise<void> {
      await prisma.shareSnippet.deleteMany({ where: { id, ownerId, bookingId: null } });
    },

    /** By id alone: `/q/:token` links are signed, the signature names the snippet. */
    async findById(id: string): Promise<SnippetWithContext | null> {
      const row = await prisma.shareSnippet.findUnique({ where: { id }, select: SNIPPET_SELECT });
      return row === null ? null : toContext(row);
    },

    async findOwned(ownerId: string, id: string): Promise<SnippetWithContext | null> {
      const row = await prisma.shareSnippet.findFirst({
        where: { id, ownerId },
        select: SNIPPET_SELECT,
      });
      return row === null ? null : toContext(row);
    },

    /** Newest first, keyset paged; one row more than `limit` says another page exists. */
    async list(
      ownerId: string,
      { after, limit }: SnippetListFilter,
    ): Promise<SnippetWithContext[]> {
      const rows = await prisma.shareSnippet.findMany({
        where: {
          ownerId,
          ...(after === undefined
            ? {}
            : {
                OR: [
                  { createdAt: { lt: toDbInstant(after.createdAt) } },
                  { createdAt: toDbInstant(after.createdAt), id: { lt: after.id } },
                ],
              }),
        },
        select: SNIPPET_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit + 1,
      });
      return rows.map(toContext);
    },

    /** @returns false when unknown, another owner's, already revoked, or already booked. */
    async revoke(ownerId: string, id: string, now: EpochMs): Promise<boolean> {
      const { count } = await prisma.shareSnippet.updateMany({
        where: { id, ownerId, revokedAt: null, bookingId: null },
        data: { revokedAt: toDbInstant(now) },
      });
      return count > 0;
    },
  };
}

export type ShareSnippetRepository = ReturnType<typeof createShareSnippetRepository>;
