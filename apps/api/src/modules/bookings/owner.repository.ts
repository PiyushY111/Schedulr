import { Prisma } from '@scheduler/db';
import type { NeedsAttentionReason } from '@scheduler/db';
import { fromDbInstant, fromIsoUtc, toDbInstant } from '@scheduler/scheduling';
import type { EpochMs, Interval } from '@scheduler/scheduling';
import type { BookingTab } from '@scheduler/shared';

import type { Database } from '../../lib/db';

import { managedBy } from './booking-hosts.repository';
import { recordSelect, toRecord } from './booking.repository';
import type { BookingRecord } from './booking.repository';
import type { BookingCursor } from './cursor';

export interface OwnerListFilter {
  hostId: string;
  now: EpochMs;
  eventTypeId?: string | undefined;
  /** Start times inside this range (from the owner-zone dates). */
  range?: Interval | undefined;
  q?: string | undefined;
  /** Phase 9 M3: true = only flagged bookings, false = only unflagged ones. */
  needsAttention?: boolean | undefined;
}

/** Phase 9 M3: the booking's Google event was moved or deleted outside the app. */
export interface AttentionRow {
  reason: NeedsAttentionReason;
  at: EpochMs;
  googleStartUtc: string | null;
  googleEndUtc: string | null;
}

export interface OwnerBookingRow extends BookingRecord {
  /** Phase 10 M3: the CSV export's "Created at". */
  createdAt: EpochMs;
  ownerNotes: string | null;
  cancelledAt: EpochMs | null;
  emailIssue: { kind: 'BOUNCED' | 'COMPLAINED' | 'SUPPRESSED' | 'FAILED'; at: EpochMs } | null;
  attention: AttentionRow | null;
}

/** The `booking.calendar-restore` outbox payload (packages/jobs booking-events). */
export interface CalendarRestore {
  bookingId: string;
  hostId: string;
  version: number;
  requestedAt: EpochMs;
}

export interface BookingEmailRow {
  id: string;
  templateKey: string;
  toEmail: string;
  status: string;
  createdAt: EpochMs;
  sentAt: EpochMs | null;
  lastEvent: { type: string; at: EpochMs; detail: Prisma.JsonValue } | null;
}

const ownerSelect = {
  ...recordSelect,
  createdAt: true,
  ownerNotes: true,
  emailIssue: true,
  emailIssueAt: true,
  needsAttention: true,
  needsAttentionAt: true,
  needsAttentionDetail: true,
} as const satisfies Prisma.BookingSelect;

const ATTENTION_CLEARED = {
  needsAttention: null,
  needsAttentionAt: null,
  needsAttentionDetail: Prisma.DbNull,
} as const;

/** `{ googleStartUtc, googleEndUtc }` as the worker stores it; anything else reads as null. */
function detailTime(detail: Prisma.JsonValue, key: 'googleStartUtc' | 'googleEndUtc') {
  if (typeof detail !== 'object' || detail === null || Array.isArray(detail)) return null;
  const value = detail[key];
  return typeof value === 'string' ? value : null;
}

/** Enough of a booking's mail for the owner's "Emails" section. */
const MAX_EMAILS = 50;

/** `%`, `_` and `\` match themselves in the search (LIKE's escape character is `\`). */
const likeEscape = (value: string) => value.replace(/[\\%_]/g, (char) => `\\${char}`);

const TAB_ORDER: Record<BookingTab, { field: 'startUtc' | 'cancelledAt'; dir: 'asc' | 'desc' }> = {
  upcoming: { field: 'startUtc', dir: 'asc' },
  past: { field: 'startUtc', dir: 'desc' },
  cancelled: { field: 'cancelledAt', dir: 'desc' },
  pending: { field: 'startUtc', dir: 'asc' },
};

function tabWhere(tab: BookingTab, now: EpochMs): Prisma.BookingWhereInput {
  switch (tab) {
    case 'upcoming':
      return { status: 'CONFIRMED', endUtc: { gte: toDbInstant(now) } };
    case 'past':
      return { status: 'CONFIRMED', endUtc: { lt: toDbInstant(now) } };
    case 'cancelled':
      return { status: 'CANCELLED' };
    // Phase 12 M2: one-on-one requests, and group sessions with an attendee waiting.
    case 'pending':
      return {
        OR: [
          { status: 'PENDING', seatLimit: null },
          { seatLimit: { not: null }, attendees: { some: { status: 'PENDING' } } },
        ],
      };
  }
}

function filterWhere({
  hostId,
  eventTypeId,
  range,
  q,
  needsAttention,
}: OwnerListFilter): Prisma.BookingWhereInput {
  const search =
    q === undefined
      ? {}
      : {
          OR: [
            { uid: q },
            {
              attendees: {
                some: {
                  OR: [
                    { name: { contains: likeEscape(q), mode: 'insensitive' as const } },
                    { email: { contains: likeEscape(q), mode: 'insensitive' as const } },
                  ],
                },
              },
            },
          ],
        };
  return {
    // Phase 13: every booking the user hosts, or of their own event types. Under AND: the
    // search below has its own OR, which must never replace this one.
    AND: [managedBy(hostId), search],
    ...(eventTypeId === undefined ? {} : { eventTypeId }),
    ...(range === undefined
      ? {}
      : { startUtc: { gte: toDbInstant(range.start), lt: toDbInstant(range.end) } }),
    ...(needsAttention === undefined
      ? {}
      : { needsAttention: needsAttention ? { not: null } : null }),
  };
}

function afterCursor(tab: BookingTab, cursor: BookingCursor): Prisma.BookingWhereInput {
  const { field, dir } = TAB_ORDER[tab];
  const key = toDbInstant(fromIsoUtc(cursor.key));
  const beyond = dir === 'asc' ? { gt: key } : { lt: key };
  const idBeyond = dir === 'asc' ? { gt: cursor.id } : { lt: cursor.id };
  return { OR: [{ [field]: beyond }, { [field]: key, id: idBeyond }] };
}

const toOwnerRow = (
  row: Prisma.BookingGetPayload<{ select: typeof ownerSelect }>,
): OwnerBookingRow => ({
  ...toRecord(row),
  createdAt: fromDbInstant(row.createdAt),
  ownerNotes: row.ownerNotes,
  cancelledAt: row.cancelledAt === null ? null : fromDbInstant(row.cancelledAt),
  emailIssue:
    row.emailIssue === null
      ? null
      : {
          kind: row.emailIssue,
          at: fromDbInstant(row.emailIssueAt ?? row.cancelledAt ?? row.startUtc),
        },
  attention:
    row.needsAttention === null
      ? null
      : {
          reason: row.needsAttention,
          at: fromDbInstant(row.needsAttentionAt ?? row.startUtc),
          googleStartUtc: detailTime(row.needsAttentionDetail ?? null, 'googleStartUtc'),
          googleEndUtc: detailTime(row.needsAttentionDetail ?? null, 'googleEndUtc'),
        },
});

/** The owner's view of bookings (Prisma lives only here and in booking.repository). */
export function createOwnerBookingRepository(prisma: Database) {
  return {
    /** One page of a tab (keyset on sort key + id), plus one extra row to know if more follow. */
    async page(
      tab: BookingTab,
      filter: OwnerListFilter,
      cursor: BookingCursor | undefined,
      limit: number,
    ) {
      const { field, dir } = TAB_ORDER[tab];
      const rows = await prisma.booking.findMany({
        where: {
          AND: [
            filterWhere(filter),
            tabWhere(tab, filter.now),
            ...(cursor === undefined ? [] : [afterCursor(tab, cursor)]),
          ],
        },
        orderBy: [{ [field]: dir }, { id: dir }],
        take: limit + 1,
        select: ownerSelect,
      });
      return rows.map(toOwnerRow);
    },

    async counts(filter: OwnerListFilter): Promise<Record<BookingTab, number>> {
      const count = (tab: BookingTab) =>
        prisma.booking.count({ where: { AND: [filterWhere(filter), tabWhere(tab, filter.now)] } });
      const [upcoming, past, cancelled, pending] = await Promise.all([
        count('upcoming'),
        count('past'),
        count('cancelled'),
        count('pending'),
      ]);
      return { upcoming, past, cancelled, pending };
    },

    async findByUid(hostId: string, uid: string): Promise<OwnerBookingRow | null> {
      const row = await prisma.booking.findFirst({
        where: { ...managedBy(hostId), uid },
        select: ownerSelect,
      });
      return row === null ? null : toOwnerRow(row);
    },

    /** Every row of a reschedule chain, and the history of all of them, oldest first. */
    async chainOf(icsUid: string) {
      const rows = await prisma.booking.findMany({
        where: { icsUid },
        orderBy: { createdAt: 'asc' },
        select: { id: true, uid: true, status: true, startUtc: true, endUtc: true },
      });
      const history = await prisma.bookingEvent.findMany({
        where: { bookingId: { in: rows.map((row) => row.id) } },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { type: true, actor: true, createdAt: true, detail: true },
      });
      return {
        rows: rows.map((row) => ({
          uid: row.uid,
          status: row.status,
          start: fromDbInstant(row.startUtc),
          end: fromDbInstant(row.endUtc),
        })),
        history: history.map((event) => ({
          type: event.type,
          actor: event.actor,
          at: fromDbInstant(event.createdAt),
          detail: event.detail,
        })),
      };
    },

    /** Emails about any booking of a reschedule chain, newest first, with their latest event. */
    async emailsOf(icsUid: string): Promise<BookingEmailRow[]> {
      const rows = await prisma.emailMessage.findMany({
        where: { booking: { icsUid } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: MAX_EMAILS,
        select: {
          id: true,
          templateKey: true,
          toEmail: true,
          status: true,
          createdAt: true,
          sentAt: true,
          events: {
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            take: 1,
            select: { type: true, createdAt: true, detail: true },
          },
        },
      });
      return rows.map(({ events, createdAt, sentAt, ...row }) => {
        const [last] = events;
        return {
          ...row,
          createdAt: fromDbInstant(createdAt),
          sentAt: sentAt === null ? null : fromDbInstant(sentAt),
          lastEvent:
            last === undefined
              ? null
              : { type: last.type, at: fromDbInstant(last.createdAt), detail: last.detail },
        };
      });
    },

    /** Phase 9 M3: active bookings flagged for the owner (the "Needs attention" badge). */
    attentionCount: (hostId: string): Promise<number> =>
      prisma.booking.count({
        where: {
          ...managedBy(hostId),
          status: { in: ['PENDING', 'CONFIRMED'] },
          needsAttention: { not: null },
        },
      }),

    /**
     * Phase 9 M3 "keep": the outbox event that makes the worker write the booking back to Google,
     * and the flag cleared, in one transaction.
     */
    async restoreCalendar(restore: CalendarRestore): Promise<void> {
      await prisma.$transaction([
        prisma.domainEvent.create({
          data: {
            type: 'booking.calendar-restore',
            aggregateId: restore.bookingId,
            payload: { ...restore },
          },
        }),
        prisma.booking.update({ where: { id: restore.bookingId }, data: ATTENTION_CLEARED }),
      ]);
    },

    async clearAttention(bookingId: string): Promise<void> {
      await prisma.booking.update({ where: { id: bookingId }, data: ATTENTION_CLEARED });
    },

    async setNotes(bookingId: string, ownerNotes: string | null): Promise<void> {
      await prisma.booking.update({
        where: { id: bookingId },
        data: { ownerNotes, events: { create: { type: 'NOTE_UPDATED', actor: 'owner' } } },
      });
    },

    /**
     * Phase 10 M3: the questions of the owner's event types (one, when filtered) for the CSV
     * export's answer columns, in event then form order (inactive ones too: old answers stay).
     */
    questionsFor: (
      hostId: string,
      eventTypeId?: string,
    ): Promise<{ id: string; label: string }[]> =>
      prisma.question.findMany({
        where: {
          eventType: { ownerId: hostId, ...(eventTypeId === undefined ? {} : { id: eventTypeId }) },
        },
        orderBy: [{ eventTypeId: 'asc' }, { position: 'asc' }],
        select: { id: true, label: true },
      }),

    /** Phase 10 M3: where "Resend confirmation" sends the owner's copy. */
    ownerEmail: async (hostId: string) =>
      (await prisma.user.findUniqueOrThrow({ where: { id: hostId }, select: { email: true } }))
        .email,

    ownerTimeZone: async (hostId: string) =>
      (await prisma.user.findUnique({ where: { id: hostId }, select: { timeZone: true } }))
        ?.timeZone ?? 'UTC',
  };
}

export type OwnerBookingRepository = ReturnType<typeof createOwnerBookingRepository>;
