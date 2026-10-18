import type { RuleViolation } from '@scheduler/scheduling';
import { ErrorCode } from '@scheduler/shared';
import type { OwnerBookingRefusalDetails } from '@scheduler/shared';

import { AppError } from '../../lib/errors';
import type { SlotCheck } from '../availability/service';

import { GlobalRuleError, SlotHeldError, SlotTakenError } from './booking-db-errors';

export interface NextSlot {
  startUtc: string;
  endUtc: string;
}

export const slotTaken = (nextSlots: readonly NextSlot[]) =>
  new AppError(ErrorCode.SLOT_TAKEN, 409, 'This time was just booked; choose another', {
    details: { nextSlots },
  });

/** Phase 12: the group session is full; `nextSlots` are times that still have seats. */
export const seatsFull = (nextSlots: readonly NextSlot[]) =>
  new AppError(ErrorCode.SEATS_FULL, 409, 'Every seat at this time is taken; choose another', {
    details: { nextSlots },
  });

export const alreadyJoined = () =>
  new AppError(ErrorCode.CONFLICT, 409, 'You already have a seat at this time');

/** Phase 11 M1: a durable hold covers the time (same shape as SLOT_TAKEN). */
export const slotHeld = (nextSlots: readonly NextSlot[]) =>
  new AppError(ErrorCode.SLOT_HELD, 409, 'This time is reserved right now; choose another', {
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

/** Phase 9 M5: the Phase 6 limit code, with the rule that refused and three valid alternatives. */
export const ruleRefused = (rule: RuleViolation, nextSlots: readonly NextSlot[]) =>
  new AppError(
    ErrorCode.BOOKING_LIMIT_REACHED,
    409,
    "This time is not available under the host's scheduling rules; choose another",
    { details: { reason: 'GLOBAL_RULE', rule, nextSlots } },
  );

/** The error a refused availability check throws inside the booking transaction. */
export function refusalFor(outcome: Exclude<SlotCheck, 'ok'>): Error {
  if (typeof outcome === 'object') return new GlobalRuleError(outcome.rule);
  switch (outcome) {
    case 'taken':
      return new SlotTakenError();
    case 'held':
      return new SlotHeldError();
    case 'limit':
      return limitReached();
    case 'unavailable':
      return slotUnavailable();
  }
}

const OWNER_REFUSAL_MESSAGES: Record<OwnerBookingRefusalDetails['reason'], string> = {
  GLOBAL_RULE: 'This time breaks one of your scheduling rules',
  OUTSIDE_AVAILABILITY: 'This time is outside your availability for this event',
  EVENT_LIMIT: 'This event has reached its booking limit for that day',
  BUSY: 'You are busy at this time',
  HELD: 'This time is held for a poll or a shared availability link',
};

/**
 * Phase 9 M9: an owner booking the checks would refuse. The owner may confirm "Book anyway"
 * (`override: true`); another booking at the same time is never overridable (SLOT_TAKEN).
 */
export function ownerOverridable(outcome: Exclude<SlotCheck, 'ok'>): AppError {
  const details: OwnerBookingRefusalDetails =
    typeof outcome === 'object'
      ? { overridable: true, reason: 'GLOBAL_RULE', rule: outcome.rule }
      : {
          overridable: true,
          reason:
            outcome === 'taken'
              ? 'BUSY'
              : outcome === 'held'
                ? 'HELD'
                : outcome === 'limit'
                  ? 'EVENT_LIMIT'
                  : 'OUTSIDE_AVAILABILITY',
        };
  return new AppError(ErrorCode.SLOT_UNAVAILABLE, 409, OWNER_REFUSAL_MESSAGES[details.reason], {
    details,
  });
}

export const keyReused = () =>
  new AppError(
    ErrorCode.IDEMPOTENCY_KEY_REUSED,
    422,
    'This Idempotency-Key was already used for a different booking',
  );

export const requestInProgress = () =>
  new AppError(ErrorCode.CONFLICT, 409, 'The same request is still being processed; retry shortly');
