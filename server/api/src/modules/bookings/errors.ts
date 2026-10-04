import type { RuleViolation } from '@scheduler/scheduling';
import { ErrorCode } from '@scheduler/shared';

import { AppError } from '../../lib/errors';
import type { SlotCheck } from '../availability/service';

import { GlobalRuleError, SlotTakenError } from './booking-db-errors';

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
    case 'limit':
      return limitReached();
    case 'unavailable':
      return slotUnavailable();
  }
}

export const keyReused = () =>
  new AppError(
    ErrorCode.IDEMPOTENCY_KEY_REUSED,
    422,
    'This Idempotency-Key was already used for a different booking',
  );

export const requestInProgress = () =>
  new AppError(ErrorCode.CONFLICT, 409, 'The same request is still being processed; retry shortly');
