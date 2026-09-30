import type { Prisma } from '@scheduler/db';
import type { BookingEventPayload, BookingEventType } from '@scheduler/jobs';
import { fromDbInstant, toDbInstant } from '@scheduler/scheduling';
import type { EpochMs } from '@scheduler/scheduling';
import { eventLocationsSchema, locationSchema } from '@scheduler/shared';
import type { Location } from '@scheduler/shared';
import { z } from 'zod';

import type { Database } from '../../lib/db';
import type { Logger } from '../../lib/logger';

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
}

export interface BookingTx {
  /** Inserts the booking with everything it owns; overlaps surface as `SlotTakenError`. */
  insert(booking: NewBooking): Promise<{ id: string }>;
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

    async findByIdempotencyKey(key: string): Promise<StoredConfirmation | null> {
      const row = await prisma.booking.findUnique({ where: { idempotencyKey: key }, select: confirmationSelect });
      return row === null ? null : toConfirmation(row);
    },

    /**
     * Runs `work` in one transaction holding the host's advisory lock
     * (`pg_advisory_xact_lock(hashtext('booking:' || hostId))`), the single serialisation point
     * for bookings, reschedules and (Phase 11) durable holds. Released at commit or rollback.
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
          icsUid: booking.uid,
          idempotencyKey: booking.idempotencyKey,
          requestHash: booking.requestHash,
          attendees: {
            create: [
              { name: booking.invitee.name, email: booking.invitee.email, timeZone: booking.invitee.timeZone },
              ...booking.guests.map((email) => ({ name: email.split('@')[0] ?? email, email, isGuest: true })),
            ],
          },
          answers: { create: booking.answers },
          tokens: {
            create: booking.tokens.map((token) => ({ ...token, expiresAt: toDbInstant(token.expiresAt) })),
          },
          events: { create: { type: 'CREATED', actor: 'invitee' } },
        },
        select: { id: true },
      });
      return created;
    },

    async outbox(type, payload) {
      await tx.domainEvent.create({
        data: { type, aggregateId: payload.bookingId, payload: payload as Prisma.InputJsonValue },
      });
    },
  };
}

export type BookingRepository = ReturnType<typeof createBookingRepository>;
