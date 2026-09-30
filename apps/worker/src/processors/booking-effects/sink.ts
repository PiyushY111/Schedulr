import type { Logger } from 'pino';

import type { WriteResultSink } from '../calendar-write/ports';

import type { BookingEffectsRepository } from './repository';

/**
 * Phase 6 `WriteResultSink`: Google's event id and the Meet link go onto the booking version the
 * write was for, with a history row. Confirmation emails poll for the link themselves.
 */
export function createBookingWriteSink(
  repository: BookingEffectsRepository,
  logger: Logger,
): WriteResultSink {
  return {
    async recorded(result) {
      await repository.recordWrite(result);
      logger.info(
        {
          bookingId: result.bookingId,
          version: result.version,
          conferenceStatus: result.conferenceStatus,
        },
        'Booking calendar event written',
      );
    },
    async failed(failure) {
      await repository.recordWriteFailure(failure);
      logger.warn(
        { bookingId: failure.bookingId, version: failure.version, error: failure.error },
        'Booking calendar write failed',
      );
    },
  };
}
