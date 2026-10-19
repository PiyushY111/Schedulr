import { toIsoUtc } from '@scheduler/scheduling';
import { ErrorCode } from '@scheduler/shared';
import type { BookingReassign } from '@scheduler/shared';

import type { Clock } from '../../../lib/clock';
import { AppError, ConflictError, fieldError, NotFoundError } from '../../../lib/errors';
import type { Logger } from '../../../lib/logger';
import type { AvailabilityInvalidator } from '../../availability/invalidation';
import type { AvailabilityService } from '../../availability/service';
import { SlotTakenError } from '../booking-db-errors';
import type { BookingRepository } from '../booking.repository';
import type { OwnerBookingRepository } from '../owner.repository';

import { assignRoundRobinHost } from './assign';
import type { RoundRobinRepository } from './round-robin.repository';

export interface ReassignServiceDeps {
  bookings: Pick<BookingRepository, 'withHostLock'>;
  owner: Pick<OwnerBookingRepository, 'findByUid'>;
  roundRobin: RoundRobinRepository;
  availability: Pick<AvailabilityService, 'eventTypeFor' | 'roundRobinCandidates' | 'busyAround'>;
  onAvailabilityChange: AvailabilityInvalidator;
  /** Wakes the outbox relay. */
  afterCommit?: () => Promise<void>;
  clock: Clock;
  logger: Logger;
}

const LIVE = new Set(['CONFIRMED', 'PENDING']);

const hostBusy = () =>
  new AppError(ErrorCode.SLOT_TAKEN, 409, 'No other host of this event is free at that time');

/** Phase 13 M3: the owner moves a round-robin booking to another host (same time). */
export function createReassignService(deps: ReassignServiceDeps) {
  const { bookings, availability, clock } = deps;

  async function reassign(ownerId: string, uid: string, { userId }: BookingReassign) {
    const row = await deps.owner.findByUid(ownerId, uid);
    if (row === null) throw new NotFoundError('Booking not found');
    if (row.eventKind !== 'ROUND_ROBIN') {
      throw new ConflictError('Only round-robin bookings can be reassigned');
    }
    // Phase 13 M5: a series has one organizer and one Google event for all of its dates.
    if (row.seriesId !== null) {
      throw new ConflictError('The dates of a series keep their host; they cannot be reassigned');
    }
    if (!LIVE.has(row.status) || row.end <= clock.now()) {
      throw new ConflictError('Only upcoming bookings can be reassigned');
    }
    const eventType = await availability.eventTypeFor(ownerId, row.eventTypeId);
    if (eventType === null) throw new NotFoundError('Booking not found');
    const previous = row.hostId;
    if (userId !== undefined && (userId === previous || !eventType.hosts.includes(userId))) {
      throw fieldError(['userId'], 'Choose another host of this event');
    }
    const google = await availability.busyAround(eventType, row.start, row.durationMin);
    let next = '';
    try {
      await bookings.withHostLock([ownerId, previous, ...eventType.hosts], async (tx) => {
        const now = clock.now();
        const current = await tx.lockBooking(row.id);
        if (current === null || !LIVE.has(current.status) || current.hostId !== previous) {
          throw new ConflictError('The booking changed meanwhile; reload it');
        }
        // The booking itself does not block its own move: it is left out of busy time.
        const candidates = () =>
          availability.roundRobinCandidates(eventType, row.start, row.durationMin, {
            repository: tx.slots,
            google,
            excludeBookingId: row.id,
          });
        next = await assignRoundRobinHost(tx, {
          eventTypeId: eventType.id,
          now,
          excluded: new Set([previous]),
          candidates:
            userId === undefined
              ? candidates
              : async () => ((await candidates()).includes(userId) ? [userId] : []),
        });
        const [previousHostEmail, previousHasDestination] = await Promise.all([
          tx.roundRobin.emailOf(previous),
          tx.roundRobin.hasDestination(previous),
        ]);
        if (previousHostEmail === null)
          throw new ConflictError('The current host no longer exists');
        const { version } = await tx.roundRobin.reassign(row.id, {
          from: previous,
          to: next,
          at: now,
        });
        await tx.outbox('booking.reassigned', {
          bookingId: row.id,
          hostId: next,
          version,
          previousHostId: previous,
          previousHostEmail,
          previousHostName: row.hostName,
          previousHasDestination,
        });
      });
    } catch (error) {
      if (error instanceof SlotTakenError) throw hostBusy();
      throw error;
    }
    for (const hostId of [previous, next]) await deps.onAvailabilityChange(hostId);
    await deps.afterCommit?.();
    deps.logger.info(
      { event: 'booking.reassigned', userId: ownerId, bookingId: row.id, from: previous, to: next },
      'Booking reassigned',
    );
  }

  /** Another account's co-host (or anyone else) is 404, never an empty list. */
  async function coHostOf(ownerId: string, userId: string) {
    if (!(await deps.roundRobin.isCoHostOf(ownerId, userId))) {
      throw new NotFoundError('Team member not found');
    }
  }

  return {
    reassign,

    /** A (removed) host's upcoming bookings of the owner's events, for "Reassign all". */
    async upcomingOf(ownerId: string, userId: string) {
      await coHostOf(ownerId, userId);
      const rows = await deps.roundRobin.upcomingHostedBy(ownerId, userId, clock.now());
      return rows.map((row) => ({ ...row, start: toIsoUtc(row.start) }));
    },

    /**
     * Reassigns each upcoming round-robin booking the host has; the rest (one-on-one, collective)
     * are listed back for the owner to handle. One failure never stops the others.
     */
    async reassignAll(ownerId: string, userId: string) {
      await coHostOf(ownerId, userId);
      const rows = await deps.roundRobin.upcomingHostedBy(ownerId, userId, clock.now());
      const reassigned: string[] = [];
      const failed: string[] = [];
      for (const row of rows.filter((candidate) => candidate.roundRobin)) {
        try {
          await reassign(ownerId, row.uid, {});
          reassigned.push(row.uid);
        } catch (error) {
          deps.logger.warn({ err: error, bookingId: row.uid }, 'Could not reassign a booking');
          failed.push(row.uid);
        }
      }
      const manual = rows.filter((row) => !row.roundRobin).map((row) => row.uid);
      return { reassigned, failed, manual };
    },
  };
}

export type ReassignService = ReturnType<typeof createReassignService>;
