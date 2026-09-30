import { dbConstraintOf, translateDbError } from '../../lib/db-errors';
import type { Logger } from '../../lib/logger';

/** The exclusion constraint that makes double-booking impossible (raw migration). */
export const BOOKING_OVERLAP_CONSTRAINT = 'bookings_no_overlap_per_host';
const IDEMPOTENCY_INDEXES = new Set(['bookings_idempotency_key_key', 'idempotency_key']);

/** Another active booking of the host overlaps: the service answers 409 SLOT_TAKEN. */
export class SlotTakenError extends Error {
  constructor(options?: ErrorOptions) {
    super('The slot is already booked', options);
    this.name = 'SlotTakenError';
  }
}

/** The Idempotency-Key was used by a concurrent request that committed first (internal). */
export class IdempotencyConflictError extends Error {
  constructor(options?: ErrorOptions) {
    super('The idempotency key is already used', options);
    this.name = 'IdempotencyConflictError';
  }
}

/**
 * For booking repositories: exclusion violation on the overlap constraint → SlotTakenError,
 * unique violation on the idempotency key → IdempotencyConflictError, anything else as
 * `translateDbError` maps it.
 */
export function translateBookingWriteError(error: unknown, logger?: Logger): unknown {
  const translated = translateDbError(error, logger);
  const constraint = dbConstraintOf(translated);
  if (constraint === BOOKING_OVERLAP_CONSTRAINT) return new SlotTakenError({ cause: error });
  if (constraint !== undefined && IDEMPOTENCY_INDEXES.has(constraint))
    return new IdempotencyConflictError({ cause: error });
  return translated;
}
