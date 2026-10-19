import { DAY_MS } from '@scheduler/scheduling';
import type { RequestReschedule } from '@scheduler/shared';

import { ConflictError } from '../../../lib/errors';
import { generateToken, hashToken } from '../../../lib/tokens';

import { notUpcoming, stillThere } from './context';
import type { BookingActionDeps } from './context';

/** Phase 10 M3: how long the invitee's "pick a new time" link works. */
export const RESCHEDULE_REQUEST_TTL_MS = 14 * DAY_MS;

/**
 * Phase 10 M3 (D2): the owner cancels an upcoming booking and asks the invitee to pick a new
 * time. One transaction: cancel (slot freed), history, a RESCHEDULE_REQUEST token, and the
 * `booking.cancelled` outbox event carrying the request (encrypted link + note). After commit the
 * worker cancels the Google event and sends the request email instead of the plain cancellation.
 */
export function createRequestReschedule(deps: BookingActionDeps) {
  return async (hostId: string, uid: string, { message }: RequestReschedule): Promise<void> => {
    const booking = await deps.owned(hostId, uid);
    const now = deps.clock.now();
    if (booking.status !== 'CONFIRMED' || booking.start <= now) throw notUpcoming();
    // Phase 12: one link cannot ask a whole group to move; each attendee reschedules their seat.
    if (booking.seatLimit !== null)
      throw new ConflictError('A group session cannot be moved for everyone; cancel it instead');
    const token = generateToken();
    await deps.bookings.withHostLock(hostId, async (tx) => {
      const current = stillThere(await tx.lockBooking(booking.id));
      if (current.status !== 'CONFIRMED' || current.start <= now) throw notUpcoming();
      await tx.cancel(current.id, { reason: message ?? null, by: 'owner', now });
      await tx.addHistory(
        current.id,
        'RESCHEDULE_REQUESTED',
        'owner',
        message === undefined ? undefined : { message },
      );
      await tx.addToken(current.id, {
        purpose: 'RESCHEDULE_REQUEST',
        tokenHash: hashToken(token),
        expiresAt: now + RESCHEDULE_REQUEST_TTL_MS,
      });
      await tx.outbox('booking.cancelled', {
        bookingId: current.id,
        hostId,
        version: current.version + 1,
        cancelledBy: 'owner',
        rescheduleRequest: {
          link: deps.cipher.encrypt(token, `booking:${current.id}:reschedule`),
          ...(message === undefined ? {} : { message }),
        },
      });
    });
    await deps.onAvailabilityChange(hostId);
    await deps.afterCommit?.();
  };
}
