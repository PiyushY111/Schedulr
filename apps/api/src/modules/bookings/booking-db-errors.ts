import type { RuleViolation } from '@scheduler/scheduling';

import { dbConstraintOf, translateDbError } from '../../lib/db-errors';
import type { Logger } from '../../lib/logger';

/**
 * The exclusion constraints that make double-booking impossible (raw migrations). Phase 13 M1
 * moved the guarantee to booking_hosts; the Phase 6 name stays mapped so a database caught
 * between the constraint and contract migrations still answers SLOT_TAKEN.
 */
export const BOOKING_OVERLAP_CONSTRAINTS: ReadonlySet<string> = new Set([
  'booking_host_no_overlap',
  'bookings_no_overlap_per_host',
]);
const IDEMPOTENCY_INDEXES = new Set([
  'bookings_idempotency_key_key',
  'attendees_idempotency_key_key',
  'idempotency_key',
]);
/** Phase 12: one active place per email per session (raw partial unique index). */
const ATTENDEE_EMAIL_INDEXES = new Set(['attendees_booking_email_active', 'booking_id,email']);

/** Another active booking of the host overlaps: the service answers 409 SLOT_TAKEN. */
export class SlotTakenError extends Error {
  constructor(options?: ErrorOptions) {
    super('The slot is already booked', options);
    this.name = 'SlotTakenError';
  }
}

/**
 * Phase 11 M1: a durable hold (poll or snippet) covers the slot; the service rolls back and
 * answers 409 SLOT_HELD with alternatives, like SLOT_TAKEN.
 */
export class SlotHeldError extends Error {
  constructor() {
    super('The slot is held for a poll or a shared link');
    this.name = 'SlotHeldError';
  }
}

/**
 * An owner-wide rule (Phase 9 M5) refuses the slot inside the booking transaction; the service
 * rolls back and answers 409 BOOKING_LIMIT_REACHED with the rule and alternatives.
 */
export class GlobalRuleError extends Error {
  constructor(readonly rule: RuleViolation) {
    super(`The slot breaks the owner's ${rule} rule`);
    this.name = 'GlobalRuleError';
  }
}

/** Phase 12: this email already has a seat in the session. */
export class AlreadyJoinedError extends Error {
  constructor(options?: ErrorOptions) {
    super('This email already has a seat in the session', options);
    this.name = 'AlreadyJoinedError';
  }
}

/** Phase 12: every seat of the session is taken (checked on the locked session row). */
export class SeatsFullError extends Error {
  constructor() {
    super('The session is full');
    this.name = 'SeatsFullError';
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
  if (constraint !== undefined && BOOKING_OVERLAP_CONSTRAINTS.has(constraint)) {
    return new SlotTakenError({ cause: error });
  }
  if (constraint !== undefined && IDEMPOTENCY_INDEXES.has(constraint))
    return new IdempotencyConflictError({ cause: error });
  if (constraint !== undefined && ATTENDEE_EMAIL_INDEXES.has(constraint))
    return new AlreadyJoinedError({ cause: error });
  return translated;
}
