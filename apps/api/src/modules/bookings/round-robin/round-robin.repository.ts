import type { Prisma } from '@scheduler/db';
import { fromDbInstant, toDbInstant } from '@scheduler/scheduling';
import type { EpochMs } from '@scheduler/scheduling';

/** An active assignment, locked for the booking transaction. */
export interface LockedAssignment {
  userId: string;
  priority: number;
  weight: number;
  lastAssignedAt: EpochMs | null;
}

export interface LockedEvent {
  assignments: LockedAssignment[];
  /** "Reset fairness": counts start here (or 30 days back, whichever is later). */
  roundRobinSince: EpochMs | null;
}

/** Phase 13 M3: round-robin reads and writes inside a booking transaction. */
export function createRoundRobinTx(tx: Prisma.TransactionClient) {
  return {
    /**
     * Locks the event's active assignment rows (FOR UPDATE) for the rest of the transaction: two
     * bookings of the same round-robin event serialise here, so each reads the fairness counts
     * the other left (other events are not blocked).
     */
    async lockAssignments(eventTypeId: string): Promise<LockedEvent> {
      const rows = await tx.$queryRaw<
        { userId: string; priority: number; weight: number; lastAssignedAt: Date | null }[]
      >`
        SELECT user_id AS "userId", priority, weight, last_assigned_at AS "lastAssignedAt"
        FROM host_assignments
        WHERE event_type_id = ${eventTypeId}::uuid AND active
        ORDER BY user_id
        FOR UPDATE`;
      const event = await tx.eventType.findUnique({
        where: { id: eventTypeId },
        select: { roundRobinSince: true },
      });
      return {
        assignments: rows.map((row) => ({
          ...row,
          lastAssignedAt: row.lastAssignedAt === null ? null : fromDbInstant(row.lastAssignedAt),
        })),
        roundRobinSince:
          event?.roundRobinSince === null || event === null
            ? null
            : fromDbInstant(event.roundRobinSince),
      };
    },

    /** Each host's live bookings of the event created since `since` (D4: the fairness window). */
    async assignedCounts(eventTypeId: string, since: EpochMs): Promise<Map<string, number>> {
      const rows = await tx.booking.groupBy({
        by: ['hostId'],
        where: {
          eventTypeId,
          status: { in: ['CONFIRMED', 'PENDING'] },
          createdAt: { gte: toDbInstant(since) },
        },
        _count: { _all: true },
      });
      return new Map(rows.map((row) => [row.hostId, row._count._all]));
    },

    async markAssigned(eventTypeId: string, userId: string, at: EpochMs): Promise<void> {
      await tx.hostAssignment.update({
        where: { eventTypeId_userId: { eventTypeId, userId } },
        data: { lastAssignedAt: toDbInstant(at) },
      });
    },

    async emailOf(userId: string): Promise<string | null> {
      return (
        (await tx.user.findUnique({ where: { id: userId }, select: { email: true } }))?.email ??
        null
      );
    },

    /** Whether the user has a Google calendar bookings are written to. */
    async hasDestination(userId: string): Promise<boolean> {
      return (await tx.calendar.count({ where: { userId, isDestination: true } })) > 0;
    },

    /**
     * Moves a live booking to another host (the sync trigger moves its ORGANIZER row, so a busy
     * new host throws 23P01 → SLOT_TAKEN). A new version and .ics SEQUENCE; the Google event and
     * Meet link belong to the old host's calendar, so they are cleared for the new write.
     */
    async reassign(
      bookingId: string,
      { from, to, at }: { from: string; to: string; at: EpochMs },
    ): Promise<{ version: number }> {
      return tx.booking.update({
        where: { id: bookingId },
        data: {
          hostId: to,
          version: { increment: 1 },
          icsSequence: { increment: 1 },
          externalEventId: null,
          meetingUrl: null,
          events: {
            create: {
              type: 'REASSIGNED',
              actor: 'owner',
              detail: { from, to },
              createdAt: toDbInstant(at),
            },
          },
        },
        select: { version: true },
      });
    },
  };
}

export type RoundRobinTx = ReturnType<typeof createRoundRobinTx>;

/** One upcoming booking a (removed) host still hosts. */
export interface HostedBooking {
  uid: string;
  title: string;
  start: EpochMs;
  roundRobin: boolean;
}

/** Phase 13 M3: reads outside a transaction (the removed co-host's bookings). */
export function createRoundRobinRepository(prisma: Prisma.TransactionClient) {
  return {
    /** A co-host of the owner, active or removed (removal keeps the team link). */
    async isCoHostOf(ownerId: string, userId: string): Promise<boolean> {
      return (
        (await prisma.user.count({
          where: { id: userId, teamOwnerId: ownerId, role: 'CO_HOST' },
        })) > 0
      );
    },

    /** Live, upcoming bookings of the owner's events that `userId` hosts, soonest first. */
    async upcomingHostedBy(
      ownerId: string,
      userId: string,
      now: EpochMs,
    ): Promise<HostedBooking[]> {
      const rows = await prisma.booking.findMany({
        where: {
          hosts: { some: { userId } },
          eventType: { ownerId },
          status: { in: ['CONFIRMED', 'PENDING'] },
          endUtc: { gt: toDbInstant(now) },
        },
        select: { uid: true, title: true, startUtc: true, eventType: { select: { kind: true } } },
        orderBy: { startUtc: 'asc' },
        take: 200,
      });
      return rows.map((row) => ({
        uid: row.uid,
        title: row.title,
        start: fromDbInstant(row.startUtc),
        roundRobin: row.eventType.kind === 'ROUND_ROBIN',
      }));
    },
  };
}

export type RoundRobinRepository = ReturnType<typeof createRoundRobinRepository>;
