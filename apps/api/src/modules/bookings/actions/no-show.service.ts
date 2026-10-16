import { ConflictError, NotFoundError } from '../../../lib/errors';

import type { BookingActionDeps } from './context';

const notStarted = () => new ConflictError('You can mark a no-show once the meeting has started');

/**
 * Phase 10 M3: mark (or unmark) one attendee as a no-show, only after the start. Recorded in the
 * history and emitted as `booking.no-show` (Phase 14 workflows; the follow-up skips when nobody
 * came).
 */
export function createMarkNoShow(deps: BookingActionDeps) {
  return async (hostId: string, uid: string, attendeeId: string, noShow: boolean) => {
    const booking = await deps.owned(hostId, uid);
    if (booking.start > deps.clock.now()) throw notStarted();
    if (booking.status !== 'CONFIRMED') {
      throw new ConflictError('Only confirmed bookings have attendees to mark');
    }
    const attendee = booking.attendees.find((candidate) => candidate.id === attendeeId);
    if (attendee === undefined) throw new NotFoundError('Attendee not found');
    await deps.bookings.withHostLock(hostId, async (tx) => {
      if (!(await tx.setNoShow(booking.id, attendeeId, noShow))) {
        throw new NotFoundError('Attendee not found');
      }
      await tx.addHistory(booking.id, 'NO_SHOW_UPDATED', 'owner', {
        attendee: attendee.email,
        noShow,
      });
      await tx.outbox('booking.no-show', {
        bookingId: booking.id,
        hostId,
        version: booking.version,
        attendeeEmail: attendee.email,
        noShow,
      });
    });
    await deps.afterCommit?.();
  };
}
