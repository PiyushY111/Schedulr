import { ErrorCode } from '@scheduler/shared';

import { AppError } from '../../lib/errors';

export interface NextSlot {
  startUtc: string;
  endUtc: string;
}

export const slotTaken = (nextSlots: readonly NextSlot[]) =>
  new AppError(ErrorCode.SLOT_TAKEN, 409, 'This time was just booked; choose another', {
    details: { nextSlots },
  });

export const slotUnavailable = () =>
  new AppError(ErrorCode.SLOT_UNAVAILABLE, 409, 'This time cannot be booked');

export const limitReached = () =>
  new AppError(
    ErrorCode.BOOKING_LIMIT_REACHED,
    409,
    'This day is fully booked; choose another day',
  );

export const keyReused = () =>
  new AppError(
    ErrorCode.IDEMPOTENCY_KEY_REUSED,
    422,
    'This Idempotency-Key was already used for a different booking',
  );

export const requestInProgress = () =>
  new AppError(ErrorCode.CONFLICT, 409, 'The same request is still being processed; retry shortly');
