import { Prisma } from '@scheduler/db';
import { fromIsoUtc, toDbInstant } from '@scheduler/scheduling';
import type { EmailCategoryValue, EmailStatusValue } from '@scheduler/shared';

import type { Database } from '../../lib/db';

import type { LogCursor } from './cursor';

export interface MessageListFilters {
  status?: readonly EmailStatusValue[] | undefined;
  category?: readonly EmailCategoryValue[] | undefined;
  from?: string | undefined;
  to?: string | undefined;
  bookingId?: string | undefined;
  domain?: string | undefined;
  q?: string | undefined;
}

export interface MessageListRow {
  id: string;
  toEmail: string;
  toName: string | null;
  subject: string;
  category: EmailCategoryValue;
  status: EmailStatusValue;
  templateKey: string;
  createdAt: Date;
  sentAt: Date | null;
  bookingId: string | null;
  resentFromId: string | null;
  lastEvent: { type: string; createdAt: Date; detail: unknown } | null;
}

export interface MessageEventRow {
  id: string;
  type: string;
  createdAt: Date;
  detail: unknown;
}

export interface MessageDetailRow extends MessageListRow {
  fromEmail: string;
  fromName: string | null;
  replyTo: string | null;
  messageIdHdr: string;
  attempts: number;
  mxHost: string | null;
  lastResponse: string | null;
  htmlBody: string | null;
  textBody: string | null;
  bodyPurgedAt: Date | null;
  hasHeaders: boolean;
  trackingEnabled: boolean;
  bookingUid: string | null;
  resends: { id: string; status: EmailStatusValue; createdAt: Date }[];
  /** Any order; the service sorts them oldest first. */
  events: MessageEventRow[];
}

export interface ResendSourceRow {
  toEmail: string;
  category: EmailCategoryValue;
  bodyPurged: boolean;
  /** How many resends of this message exist already. */
  resends: number;
}

export interface MessagesRepository {
  /** Newest first, strictly after `after`; at most `limit` rows. */
  list: (
    query: MessageListFilters & { limit: number; after: LogCursor | null },
  ) => Promise<MessageListRow[]>;
  find: (id: string) => Promise<MessageDetailRow | null>;
  /** Null when the message is unknown or no headers were recorded (not sent yet). */
  headers: (id: string) => Promise<string | null>;
  resendSource: (id: string) => Promise<ResendSourceRow | null>;
  suppressionsFor: (email: string) => Promise<
    {
      email: string;
      scope: 'ALL' | 'REMINDER';
      reason: 'HARD_BOUNCE' | 'COMPLAINT' | 'UNSUBSCRIBE' | 'MANUAL';
    }[]
  >;
}

/** An ISO instant as the driver binds it (timestamptz). */
export const dbInstant = (iso: string) => toDbInstant(fromIsoUtc(iso));

/** `ILIKE` pattern for "contains q": the user's `%`, `_` and `\` match themselves. */
export const containsPattern = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/**
 * The ids of one page, by the filters. Raw SQL so the search is written the way the trigram
 * indexes are defined (`to_email::text`, `subject`) and the keyset uses the
 * (`created_at` DESC, `id` DESC) index.
 */
export function messageIdsQuery(
  filters: MessageListFilters,
  after: LogCursor | null,
  limit: number,
): Prisma.Sql {
  const where: Prisma.Sql[] = [Prisma.sql`TRUE`];
  if (filters.status?.length) {
    where.push(Prisma.sql`m.status::text IN (${Prisma.join(filters.status)})`);
  }
  if (filters.category?.length) {
    where.push(Prisma.sql`m.category::text IN (${Prisma.join(filters.category)})`);
  }
  if (filters.from) where.push(Prisma.sql`m.created_at >= ${dbInstant(filters.from)}`);
  if (filters.to) where.push(Prisma.sql`m.created_at < ${dbInstant(filters.to)}`);
  if (filters.bookingId) where.push(Prisma.sql`m.booking_id = ${filters.bookingId}::uuid`);
  if (filters.domain) {
    where.push(Prisma.sql`lower(split_part(m.to_email::text, '@', 2)) = ${filters.domain}`);
  }
  if (filters.q) {
    const pattern = containsPattern(filters.q);
    where.push(Prisma.sql`(m.to_email::text ILIKE ${pattern} OR m.subject ILIKE ${pattern})`);
  }
  if (after !== null) {
    where.push(
      Prisma.sql`(m.created_at, m.id) < (${dbInstant(after.createdAt)}, ${after.id}::uuid)`,
    );
  }
  return Prisma.sql`
    SELECT m.id FROM email_messages m
    WHERE ${Prisma.join(where, ' AND ')}
    ORDER BY m.created_at DESC, m.id DESC
    LIMIT ${limit}`;
}

const listSelect = {
  id: true,
  toEmail: true,
  toName: true,
  subject: true,
  category: true,
  status: true,
  templateKey: true,
  createdAt: true,
  sentAt: true,
  bookingId: true,
  resentFromId: true,
  events: {
    orderBy: { createdAt: 'desc' },
    take: 1,
    select: { type: true, createdAt: true, detail: true },
  },
} as const satisfies Prisma.EmailMessageSelect;

type ListSelected = Prisma.EmailMessageGetPayload<{ select: typeof listSelect }>;

const listRowOf = ({ events, ...row }: ListSelected): MessageListRow => ({
  ...row,
  lastEvent: events[0] ?? null,
});

/** Phase 10 M6: the message log (the only Prisma caller of this module's messages). */
export function createMessagesRepository(prisma: Database): MessagesRepository {
  return {
    async list({ limit, after, ...filters }) {
      const ids = await prisma.$queryRaw<{ id: string }[]>(messageIdsQuery(filters, after, limit));
      if (ids.length === 0) return [];
      const rows = await prisma.emailMessage.findMany({
        where: { id: { in: ids.map((row) => row.id) } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: listSelect,
      });
      return rows.map(listRowOf);
    },

    async find(id) {
      const row = await prisma.emailMessage.findUnique({
        where: { id },
        select: {
          ...listSelect,
          fromEmail: true,
          fromName: true,
          replyTo: true,
          messageIdHdr: true,
          attempts: true,
          mxHost: true,
          lastResponse: true,
          htmlBody: true,
          textBody: true,
          bodyPurgedAt: true,
          rawHeaders: true,
          trackingEnabled: true,
          booking: { select: { uid: true } },
          resends: {
            orderBy: { createdAt: 'asc' },
            select: { id: true, status: true, createdAt: true },
          },
          events: {
            orderBy: { createdAt: 'asc' },
            select: { id: true, type: true, createdAt: true, detail: true },
          },
        },
      });
      if (row === null) return null;
      const { events, booking, rawHeaders, ...rest } = row;
      return {
        ...rest,
        lastEvent: events.at(-1) ?? null,
        hasHeaders: rawHeaders !== null,
        bookingUid: booking?.uid ?? null,
        events,
      };
    },

    async headers(id) {
      const row = await prisma.emailMessage.findUnique({
        where: { id },
        select: { rawHeaders: true },
      });
      return row?.rawHeaders ?? null;
    },

    async resendSource(id) {
      const row = await prisma.emailMessage.findUnique({
        where: { id },
        select: {
          toEmail: true,
          category: true,
          htmlBody: true,
          _count: { select: { resends: true } },
        },
      });
      if (row === null) return null;
      return {
        toEmail: row.toEmail,
        category: row.category,
        bodyPurged: row.htmlBody === null,
        resends: row._count.resends,
      };
    },

    suppressionsFor: (email) =>
      prisma.suppression.findMany({
        where: { email },
        select: { email: true, scope: true, reason: true },
      }),
  };
}
