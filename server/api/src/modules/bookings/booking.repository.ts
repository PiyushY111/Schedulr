import { z } from 'zod';

import type { Prisma } from '@scheduler/db';
import type { BookingEventPayload, BookingEventType } from '@scheduler/jobs';
import { fromDbInstant, toDbInstant } from '@scheduler/scheduling';
import type { EpochMs } from '@scheduler/scheduling';
import { eventLocationsSchema, locationSchema } from '@scheduler/shared';
import type { Location } from '@scheduler/shared';

import type { Database } from '../../lib/db';
import type { Logger } from '../../lib/logger';
import { createSlotsRepository } from '../availability/repository';
import type { SlotsRepository } from '../availability/repository';

import { translateBookingWriteError } from './booking-db-errors';

/** What the booking page books: display fields the slot engine doesn't need. */
export interface BookableEvent {
  id: string;
  ownerId: string;
  title: string;
  locations: Location[];
  redirectUrl: string | null;
  hostName: string;
}

/** Stored on the booking: the chosen location plus what resolving it needs later. */
export interface LocationSnapshot {
  location: Location | null;
  inviteePhone: string | null;
}

export const locationSnapshotSchema = z.object({
  location: locationSchema.nullable(),
  inviteePhone: z.string().nullable(),
});

export interface StoredConfirmation {
  id: string;
  uid: string;
  requestHash: string | null;
  start: EpochMs;
  end: EpochMs;
  inviteeTimeZone: string;
  title: string;
  location: LocationSnapshot;
  redirectUrl: string | null;
  hostName: string;
}

export interface NewBooking {
  uid: string;
  eventTypeId: string;
  hostId: string;
  start: EpochMs;
  end: EpochMs;
  durationMin: number;
  inviteeTimeZone: string;
  title: string;
  location: LocationSnapshot;
  idempotencyKey: string;
  requestHash: string;
  invitee: { name: string; email: string; timeZone: string };
  guests: string[];
  answers: { questionId: string; value: Prisma.InputJsonValue; labelSnapshot: string }[];
  tokens: { purpose: 'MANAGE' | 'ICS'; tokenHash: string; expiresAt: EpochMs }[];
  /** Set for a reschedule: the new row continues the old one's chain (same UID and event). */
  chain?: {
    rescheduledFromId: string;
    icsUid: string;
    icsSequence: number;
    version: number;
    rescheduleCount: number;
    externalEventId: string | null;
    meetingUrl: string | null;
  };
}

export interface BookingTx {
  /** Slot inputs read on this transaction's connection (the recheck never touches the pool). */
  slots: SlotsRepository;
  /** Inserts the booking with everything it owns; overlaps surface as `SlotTakenError`. */
  insert(booking: NewBooking): Promise<{ id: string }>;
  /** Locks the row until commit (`FOR UPDATE`): concurrent changes of one booking serialise. */
  lockBooking(bookingId: string): Promise<BookingRecord | null>;
  /** The old row of a reschedule: it stops blocking time inside this transaction. */
  supersede(bookingId: string): Promise<void>;
  revokeTokens(
    bookingId: string,
    purposes: readonly ('MANAGE' | 'ICS')[],
    now: EpochMs,
  ): Promise<void>;
  cancel(
    bookingId: string,
    change: { reason: string | null; by: 'owner' | 'invitee'; now: EpochMs },
  ): Promise<void>;
  outbox<T extends BookingEventType>(type: T, payload: BookingEventPayload<T>): Promise<void>;
}

const confirmationSelect = {
  id: true,
  uid: true,
  requestHash: true,
  startUtc: true,
  endUtc: true,
  inviteeTimeZone: true,
  title: true,
  location: true,
  host: { select: { name: true } },
  eventType: { select: { settings: { select: { redirectUrl: true } } } },
} as const;

type ConfirmationRow = Prisma.BookingGetPayload<{ select: typeof confirmationSelect }>;

export const snapshotOf = (json: unknown): LocationSnapshot => {
  const parsed = locationSnapshotSchema.safeParse(json);
  return parsed.success ? parsed.data : { location: null, inviteePhone: null };
};

const toConfirmation = (row: ConfirmationRow): StoredConfirmation => ({
  id: row.id,
  uid: row.uid,
  requestHash: row.requestHash,
  start: fromDbInstant(row.startUtc),
  end: fromDbInstant(row.endUtc),
  inviteeTimeZone: row.inviteeTimeZone,
  title: row.title,
  location: snapshotOf(row.location),
  redirectUrl: row.eventType.settings?.redirectUrl ?? null,
  hostName: row.host.name,
});

/** A booking with what the invitee pages, .ics files and emails need. */
export interface BookingRecord {
  id: string;
  uid: string;
  icsUid: string;
  icsSequence: number;
  version: number;
  status: 'PENDING' | 'CONFIRMED' | 'CANCELLED' | 'RESCHEDULED';
  start: EpochMs;
  end: EpochMs;
  durationMin: number;
  title: string;
  eventTypeId: string;
  hostId: string;
  hostName: string;
  /** For the invitee's reschedule page (slots of the same event). */
  username: string;
  eventSlug: string;
  inviteeTimeZone: string;
  location: LocationSnapshot;
  meetingUrl: string | null;
  externalEventId: string | null;
  rescheduleCount: number;
  rescheduledFromId: string | null;
  cancelReason: string | null;
  cancelledBy: string | null;
  cancelledAt: EpochMs | null;
  attendees: { name: string; email: string; isGuest: boolean; timeZone: string | null }[];
  answers: { questionId: string; value: Prisma.JsonValue; labelSnapshot: string }[];
}

export const recordSelect = {
  id: true,
  uid: true,
  icsUid: true,
  icsSequence: true,
  version: true,
  status: true,
  startUtc: true,
  endUtc: true,
  durationMin: true,
  title: true,
  eventTypeId: true,
  hostId: true,
  inviteeTimeZone: true,
  location: true,
  meetingUrl: true,
  externalEventId: true,
  rescheduleCount: true,
  rescheduledFromId: true,
  cancelReason: true,
  cancelledBy: true,
  cancelledAt: true,
  host: { select: { name: true, username: true } },
  eventType: { select: { slug: true } },
  attendees: {
    select: { name: true, email: true, isGuest: true, timeZone: true },
    orderBy: { isGuest: 'asc' },
  },
  answers: { select: { questionId: true, value: true, labelSnapshot: true } },
} as const satisfies Prisma.BookingSelect;

export type RecordRow = Prisma.BookingGetPayload<{ select: typeof recordSelect }>;

export const toRecord = (row: RecordRow): BookingRecord => ({
  id: row.id,
  uid: row.uid,
  icsUid: row.icsUid,
  icsSequence: row.icsSequence,
  version: row.version,
  status: row.status,
  start: fromDbInstant(row.startUtc),
  end: fromDbInstant(row.endUtc),
  durationMin: row.durationMin,
  title: row.title,
  eventTypeId: row.eventTypeId,
  hostId: row.hostId,
  hostName: row.host.name,
  username: row.host.username,
  eventSlug: row.eventType.slug,
  inviteeTimeZone: row.inviteeTimeZone,
  location: snapshotOf(row.location),
  meetingUrl: row.meetingUrl,
  externalEventId: row.externalEventId,
  rescheduleCount: row.rescheduleCount,
  rescheduledFromId: row.rescheduledFromId,
  cancelReason: row.cancelReason,
  cancelledBy: row.cancelledBy,
  cancelledAt: row.cancelledAt === null ? null : fromDbInstant(row.cancelledAt),
  attendees: row.attendees,
  answers: row.answers,
});

/** The only Prisma caller for bookings. */
export function createBookingRepository(prisma: Database, logger?: Logger) {
  return {
    async findBookableEvent(ownerId: string, eventTypeId: string): Promise<BookableEvent | null> {
      const row = await prisma.eventType.findFirst({
        where: { id: eventTypeId, ownerId, deletedAt: null },
        select: {
          id: true,
          ownerId: true,
          title: true,
          locations: true,
          owner: { select: { name: true } },
          settings: { select: { redirectUrl: true } },
        },
      });
      if (row === null) return null;
      return {
        id: row.id,
        ownerId: row.ownerId,
        title: row.title,
        locations: eventLocationsSchema.safeParse(row.locations).data ?? [],
        redirectUrl: row.settings?.redirectUrl ?? null,
        hostName: row.owner.name,
      };
    },

    async findById(bookingId: string): Promise<BookingRecord | null> {
      const row = await prisma.booking.findUnique({
        where: { id: bookingId },
        select: recordSelect,
      });
      return row === null ? null : toRecord(row);
    },

    /** The booking a live (not revoked, not expired) token of `purpose` belongs to. */
    async findByToken(
      tokenHash: string,
      purpose: 'MANAGE' | 'ICS',
      now: EpochMs,
    ): Promise<BookingRecord | null> {
      const token = await prisma.bookingToken.findUnique({
        where: { tokenHash },
        select: {
          purpose: true,
          revokedAt: true,
          expiresAt: true,
          booking: { select: recordSelect },
        },
      });
      if (token?.purpose !== purpose || token.revokedAt !== null) return null;
      if (fromDbInstant(token.expiresAt) <= now) return null;
      return toRecord(token.booking);
    },

    async findByIdempotencyKey(key: string): Promise<StoredConfirmation | null> {
      const row = await prisma.booking.findUnique({
        where: { idempotencyKey: key },
        select: confirmationSelect,
      });
      return row === null ? null : toConfirmation(row);
    },

    /**
     * Runs `work` in one transaction holding the host's advisory lock
     * (`pg_advisory_xact_lock(hashtext('booking:' || hostId))`), the single serialisation point
     * for bookings, reschedules and (Phase 11) durable holds. Released at commit or rollback.
     * Phase 9: the owner-wide count rules (max per day/week, hours per day) are re-checked under
     * this same per-owner lock, so no separate `owner-rules` lock is needed.
     */
    async withHostLock<T>(hostId: string, work: (tx: BookingTx) => Promise<T>): Promise<T> {
      try {
        return await prisma.$transaction(
          async (tx) => {
            await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('booking:' || ${hostId}))`;
            return work(bookingTx(tx));
          },
          { timeout: TX_TIMEOUT_MS },
        );
      } catch (error) {
        throw translateBookingWriteError(error, logger);
      }
    },
  };
}

const TX_TIMEOUT_MS = 10_000;

function bookingTx(tx: Prisma.TransactionClient): BookingTx {
  return {
    slots: createSlotsRepository(tx),
    async insert(booking) {
      const created = await tx.booking.create({
        data: {
          uid: booking.uid,
          eventTypeId: booking.eventTypeId,
          hostId: booking.hostId,
          startUtc: toDbInstant(booking.start),
          endUtc: toDbInstant(booking.end),
          durationMin: booking.durationMin,
          inviteeTimeZone: booking.inviteeTimeZone,
          title: booking.title,
          location: booking.location as unknown as Prisma.InputJsonValue,
          icsUid: booking.chain?.icsUid ?? booking.uid,
          icsSequence: booking.chain?.icsSequence ?? 0,
          version: booking.chain?.version ?? 1,
          rescheduleCount: booking.chain?.rescheduleCount ?? 0,
          rescheduledFromId: booking.chain?.rescheduledFromId ?? null,
          externalEventId: booking.chain?.externalEventId ?? null,
          meetingUrl: booking.chain?.meetingUrl ?? null,
          idempotencyKey: booking.idempotencyKey,
          requestHash: booking.requestHash,
          attendees: {
            create: [
              {
                name: booking.invitee.name,
                email: booking.invitee.email,
                timeZone: booking.invitee.timeZone,
              },
              ...booking.guests.map((email) => ({
                name: email.split('@')[0] ?? email,
                email,
                isGuest: true,
              })),
            ],
          },
          answers: { create: booking.answers },
          tokens: {
            create: booking.tokens.map((token) => ({
              ...token,
              expiresAt: toDbInstant(token.expiresAt),
            })),
          },
          events: {
            create:
              booking.chain === undefined
                ? { type: 'CREATED', actor: 'invitee' }
                : {
                    type: 'RESCHEDULED',
                    actor: 'invitee',
                    detail: { from: booking.chain.rescheduledFromId },
                  },
          },
        },
        select: { id: true },
      });
      return created;
    },

    async lockBooking(bookingId) {
      await tx.$queryRaw`SELECT id FROM bookings WHERE id = ${bookingId}::uuid FOR UPDATE`;
      const row = await tx.booking.findUnique({ where: { id: bookingId }, select: recordSelect });
      return row === null ? null : toRecord(row);
    },

    async supersede(bookingId) {
      await tx.booking.update({
        where: { id: bookingId },
        data: {
          status: 'RESCHEDULED',
          events: { create: { type: 'RESCHEDULED', actor: 'invitee' } },
        },
      });
    },

    async revokeTokens(bookingId, purposes, now) {
      await tx.bookingToken.updateMany({
        where: { bookingId, purpose: { in: [...purposes] }, revokedAt: null },
        data: { revokedAt: toDbInstant(now) },
      });
    },

    async cancel(bookingId, { reason, by, now }) {
      await tx.booking.update({
        where: { id: bookingId },
        data: {
          status: 'CANCELLED',
          cancelReason: reason,
          cancelledBy: by,
          cancelledAt: toDbInstant(now),
          icsSequence: { increment: 1 },
          version: { increment: 1 },
          events: {
            create: {
              type: 'CANCELLED',
              actor: by,
              ...(reason === null ? {} : { detail: { reason } }),
            },
          },
        },
      });
    },

    async outbox(type, payload) {
      await tx.domainEvent.create({
        data: { type, aggregateId: payload.bookingId, payload: payload },
      });
    },
  };
}

export type BookingRepository = ReturnType<typeof createBookingRepository>;
