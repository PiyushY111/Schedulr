import type { Prisma } from '@scheduler/db';

import type { Database } from '../../lib/db';

/**
 * Phase 13 M1: bookings `userId` hosts, organizer or not. Every per-host read (bookings list,
 * calendar, busy time, counts) filters with this instead of `hostId`, which now only names the
 * organizer (emails, .ics ORGANIZER, Google destination calendar).
 */
export const hostedBy = (userId: string) =>
  ({ hosts: { some: { userId } } }) satisfies Prisma.BookingWhereInput;

/**
 * Phase 13 M2: the bookings list and detail of `userId` — those they host, plus every booking of
 * their own event types (an owner may set up a collective event without hosting it).
 */
export const managedBy = (userId: string) =>
  ({
    OR: [hostedBy(userId), { eventType: { ownerId: userId } }],
  }) satisfies Prisma.BookingWhereInput;

/** Works on the client or inside a booking transaction. */
export function createBookingHostsRepository(prisma: Database | Prisma.TransactionClient) {
  return {
    /**
     * Adds HOST rows (collective events, M2). Time and active flag are copied from the booking
     * row in the same statement, so they can never disagree with it; the sync trigger keeps them
     * in step afterwards. An overlap for any host throws 23P01 (booking_host_no_overlap).
     */
    async addHosts(bookingId: string, userIds: readonly string[]): Promise<void> {
      if (userIds.length === 0) return;
      await prisma.$executeRaw`
        INSERT INTO "booking_hosts" ("booking_id", "user_id", "role", "start_utc", "end_utc", "active")
        SELECT b."id", host."id", 'HOST', b."start_utc", b."end_utc", "booking_holds_time"(b."status")
        FROM "bookings" b CROSS JOIN unnest(${[...userIds]}::uuid[]) AS host("id")
        WHERE b."id" = ${bookingId}::uuid
        ON CONFLICT ("booking_id", "user_id") DO NOTHING`;
    },
  };
}

export type BookingHostsRepository = ReturnType<typeof createBookingHostsRepository>;
