import type { BookingStatus, Prisma } from '@scheduler/db';
import { fromDbInstant, toDbInstant } from '@scheduler/scheduling';
import type { EpochMs, RecurrenceFreq } from '@scheduler/scheduling';

import type { Database } from '../../../lib/db';

/** One booking of a series: a date of the rule (`occurrenceIndex`), or a detached one. */
export interface SeriesMember {
  id: string;
  uid: string;
  /** Null for a detached (rescheduled) date: its original start is `recurrenceId`. */
  occurrenceIndex: number | null;
  recurrenceId: EpochMs | null;
  start: EpochMs;
  end: EpochMs;
  status: BookingStatus;
  version: number;
  hostId: string;
  hostIds: string[];
  rescheduleCount: number;
  cancelledAt: EpochMs | null;
}

export interface SeriesRecord {
  id: string;
  eventTypeId: string;
  organizerId: string;
  freq: RecurrenceFreq;
  count: number;
  timeZone: string;
  status: 'ACTIVE' | 'CANCELLED';
  /** Set once later dates were cancelled: the last one kept. */
  until: EpochMs | null;
  icsUid: string;
  icsSequence: number;
  version: number;
  meetingUrl: string | null;
  /** Every booking of the series, by start. */
  members: SeriesMember[];
}

export interface NewSeries {
  eventTypeId: string;
  organizerId: string;
  freq: RecurrenceFreq;
  count: number;
  rrule: string;
  timeZone: string;
  startLocal: string;
  icsUid: string;
}

const ACTIVE: BookingStatus[] = ['CONFIRMED', 'PENDING'];

const seriesSelect = {
  id: true,
  eventTypeId: true,
  organizerId: true,
  freq: true,
  count: true,
  timeZone: true,
  status: true,
  untilUtc: true,
  icsUid: true,
  icsSequence: true,
  version: true,
  meetingUrl: true,
  bookings: {
    select: {
      id: true,
      uid: true,
      occurrenceIndex: true,
      recurrenceIdUtc: true,
      startUtc: true,
      endUtc: true,
      status: true,
      version: true,
      hostId: true,
      rescheduleCount: true,
      cancelledAt: true,
      hosts: { select: { userId: true } },
    },
    orderBy: [{ startUtc: 'asc' }, { createdAt: 'asc' }],
  },
} as const satisfies Prisma.RecurringSeriesSelect;

type SeriesRow = Prisma.RecurringSeriesGetPayload<{ select: typeof seriesSelect }>;

const instantOrNull = (value: Date | null) => (value === null ? null : fromDbInstant(value));

const toSeries = (row: SeriesRow): SeriesRecord => ({
  id: row.id,
  eventTypeId: row.eventTypeId,
  organizerId: row.organizerId,
  freq: row.freq,
  count: row.count,
  timeZone: row.timeZone,
  status: row.status,
  until: instantOrNull(row.untilUtc),
  icsUid: row.icsUid,
  icsSequence: row.icsSequence,
  version: row.version,
  meetingUrl: row.meetingUrl,
  members: row.bookings.map((booking) => ({
    id: booking.id,
    uid: booking.uid,
    occurrenceIndex: booking.occurrenceIndex,
    recurrenceId: instantOrNull(booking.recurrenceIdUtc),
    start: fromDbInstant(booking.startUtc),
    end: fromDbInstant(booking.endUtc),
    status: booking.status,
    version: booking.version,
    hostId: booking.hostId,
    hostIds: booking.hosts.map((host) => host.userId),
    rescheduleCount: booking.rescheduleCount,
    cancelledAt: instantOrNull(booking.cancelledAt),
  })),
});

/**
 * A date of the series changed (cancelled, moved): the series' calendar object changes with it
 * (SEQUENCE and version up). `settle`: once no date is live any more, the series is cancelled —
 * a reschedule passes false, its new date is inserted right after.
 */
export async function touchSeries(
  tx: Prisma.TransactionClient,
  seriesId: string,
  { settle }: { settle: boolean },
): Promise<void> {
  const live =
    settle && (await tx.booking.count({ where: { seriesId, status: { in: ACTIVE } } })) > 0;
  await tx.recurringSeries.update({
    where: { id: seriesId },
    data: {
      icsSequence: { increment: 1 },
      version: { increment: 1 },
      ...(settle && !live ? { status: 'CANCELLED' } : {}),
    },
  });
}

/** Phase 13 M5: series reads and writes inside a booking transaction. */
export function createSeriesTx(tx: Prisma.TransactionClient) {
  return {
    async create(series: NewSeries): Promise<{ id: string }> {
      return tx.recurringSeries.create({ data: series, select: { id: true } });
    },

    /** Locks the series row until commit: changes of one series serialise. */
    async lock(seriesId: string): Promise<SeriesRecord | null> {
      await tx.$queryRaw`SELECT id FROM recurring_series WHERE id = ${seriesId}::uuid FOR UPDATE`;
      const row = await tx.recurringSeries.findUnique({
        where: { id: seriesId },
        select: seriesSelect,
      });
      return row === null ? null : toSeries(row);
    },

    /** The rule now ends at `until` (the later dates were cancelled). */
    async endAt(seriesId: string, until: EpochMs): Promise<void> {
      await tx.recurringSeries.update({
        where: { id: seriesId },
        data: { untilUtc: toDbInstant(until) },
      });
    },
  };
}

export type SeriesTx = ReturnType<typeof createSeriesTx>;

/** Phase 13 M5: series reads outside a transaction (the manage page, the owner's drawer). */
export function createSeriesRepository(prisma: Database) {
  return {
    async find(seriesId: string): Promise<SeriesRecord | null> {
      const row = await prisma.recurringSeries.findUnique({
        where: { id: seriesId },
        select: seriesSelect,
      });
      return row === null ? null : toSeries(row);
    },
  };
}

export type SeriesRepository = ReturnType<typeof createSeriesRepository>;
