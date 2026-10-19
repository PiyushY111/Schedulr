import { z } from 'zod';

import { timeZoneSchema } from '../schemas/auth';

import { buildBookingSchema, E164 } from './build-booking-schema';
import type { BuildBookingSchemaInput } from './build-booking-schema';
import { recurrenceRequestSchema } from './series';
import type { SeriesView } from './series';

/** One key per booking attempt (a UUID, reused on network retries). */
export const IDEMPOTENCY_KEY_HEADER = 'Idempotency-Key';

export const idempotencyKeySchema = z
  .string('Send an Idempotency-Key header')
  .regex(/^[A-Za-z0-9_-]{16,128}$/, 'Use 16–128 letters, digits, - or _ as the Idempotency-Key');

const RFC_3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;
const instant = z.string().regex(RFC_3339, 'Use an ISO instant, like 2026-10-05T10:00:00Z');

/** Phase 12 M2: the owner's (or an approve link's) decline, with an optional note to the invitee. */
export const declineRequestSchema = z.strictObject({
  reason: z.string().trim().max(1000, 'Use at most 1000 characters').optional(),
});

/** Phase 12 M2 `POST /bookings/approvals`: up to 50 requests at once, each decided on its own. */
export const MAX_BULK_APPROVALS = 50;
export const bulkApprovalSchema = z.strictObject({
  action: z.enum(['approve', 'decline']),
  items: z
    .array(z.strictObject({ uid: z.string().min(1).max(64), attendeeId: z.uuid().optional() }))
    .min(1, 'Choose at least one request')
    .max(MAX_BULK_APPROVALS, `Choose at most ${String(MAX_BULK_APPROVALS)} requests`),
  reason: z.string().trim().max(1000, 'Use at most 1000 characters').optional(),
});
export type BulkApproval = z.infer<typeof bulkApprovalSchema>;

/** One item of a bulk decision: `CONFLICT` when it was already decided, `APPROVAL_EXPIRED`, … */
export interface BulkApprovalResult {
  uid: string;
  attendeeId?: string;
  ok: boolean;
  code?: string;
}

/**
 * Phase 12 M2 `GET /public/approvals/:token`: what an approve/decline link would do. Reading it
 * never changes anything (mail scanners open links); the page POSTs to act.
 */
export interface PublicApprovalView {
  action: 'approve' | 'decline';
  /** `PENDING` until decided; then what happened (the link is spent). */
  status: 'PENDING' | 'CONFIRMED' | 'DECLINED' | 'EXPIRED' | 'CANCELLED';
  title: string;
  inviteeName: string;
  startUtc: string;
  endUtc: string;
  /** The owner's zone, to show the time as they see it. */
  timeZone: string;
  expiresAt: string;
}

/** Phase 12 `GET /public/:username/:eventSlug/attendees?startUtc=`: one group session's time. */
export const sessionAttendeesQuerySchema = z.strictObject({ startUtc: instant });

const durationIn = (durations: readonly number[]) =>
  z.int().refine((minutes) => durations.includes(minutes), 'Choose one of the listed durations');

export interface BookingRequestInput extends BuildBookingSchemaInput {
  durations: readonly number[];
  /** How many locations the event offers (0 = "details will be shared by the host"). */
  locationCount: number;
}

/**
 * `POST /public/bookings/:username/:eventSlug` body: when and how, plus the invitee's form
 * (nested because the form schema carries refinements). The web app builds the same schema.
 */
export function bookingRequestSchemaFor(input: BookingRequestInput) {
  return z.strictObject({
    startUtc: instant,
    durationMin: durationIn(input.durations),
    /** The invitee's zone (emails, the manage page). */
    timeZone: timeZoneSchema,
    locationIndex: z
      .int()
      .min(0)
      .max(Math.max(input.locationCount - 1, 0), 'Choose one of the listed locations')
      .default(0),
    /** For "the host calls you" locations. */
    inviteePhone: z
      .string()
      .trim()
      .regex(E164, 'Use an international number, like +44 20 7946 0958')
      .optional(),
    /** The soft hold taken when the slot was picked; released once booked. */
    holdId: z.uuid('Send the hold id you were given').optional(),
    /** Phase 10 M3 (D2): booked from the owner's "please pick a new time" email. */
    rescheduleRequestToken: z.string().min(20).max(100).optional(),
    /**
     * Phase 13 M4: the opaque `rs` token of a routed booking link. Any string is accepted: an
     * unknown or tampered one links nothing, it never refuses the booking.
     */
    routingToken: z.string().max(200).optional(),
    /** Phase 13 M5: book the same time weekly or every other week (all dates or none). */
    recurrence: recurrenceRequestSchema.optional(),
    form: buildBookingSchema(input),
  });
}

export type BookingRequest = z.output<ReturnType<typeof bookingRequestSchemaFor>>;

/** `POST /public/manage/:token/reschedule` body. */
export function rescheduleRequestSchemaFor(input: { durations: readonly number[] }) {
  return z.strictObject({
    startUtc: instant,
    durationMin: durationIn(input.durations).optional(),
    timeZone: timeZoneSchema,
  });
}

export type RescheduleRequest = z.output<ReturnType<typeof rescheduleRequestSchemaFor>>;

export const cancelRequestSchema = z.strictObject({
  reason: z.string().trim().max(1000, 'Use at most 1000 characters').optional(),
});

export type CancelRequest = z.output<typeof cancelRequestSchema>;

/** What the invitee sees about the meeting place (from `resolveLocation`). */
export interface BookingLocationView {
  kind: string;
  label: string;
  text: string;
  href: string | null;
}

/** 201 body of a booking or reschedule. */
export interface BookingConfirmation {
  uid: string;
  /** Phase 12 M2: PENDING = a request waiting for the owner's approval ("Request sent"). */
  status: 'CONFIRMED' | 'PENDING';
  startUtc: string;
  endUtc: string;
  timeZone: string;
  title: string;
  location: BookingLocationView;
  /** Null only on a late replay whose links are no longer cached (the email still has them). */
  manageUrl: string | null;
  icsUrl: string | null;
  redirectUrl: string | null;
  /** Phase 13 M5: every date of a booked series (the fields above are its first). */
  series?: { freq: SeriesView['freq']; occurrences: { startUtc: string; endUtc: string }[] };
}

export type PolicyRule = 'not_active' | 'started' | 'notice' | 'max_reschedules';

/** `GET /public/manage/:token`: the invitee's booking, without anything private to the owner. */
export interface ManageView {
  uid: string;
  status: 'PENDING' | 'CONFIRMED' | 'CANCELLED' | 'RESCHEDULED' | 'DECLINED' | 'EXPIRED';
  title: string;
  startUtc: string;
  endUtc: string;
  timeZone: string;
  durationMin: number;
  /** Durations a reschedule may choose. */
  durations: number[];
  hostName: string;
  username: string;
  eventSlug: string;
  /**
   * Phase 11: where "Book a new time" goes after a cancellation; null when the booking came
   * through a private link (its event may be hidden, and the link is used up).
   */
  bookAgainPath: string | null;
  location: BookingLocationView;
  cancelReason: string | null;
  canReschedule: boolean;
  canCancel: boolean;
  rescheduleBlockedBy: PolicyRule | null;
  cancelBlockedBy: PolicyRule | null;
  /** Phase 13 M5: the series this booking belongs to (null: a single booking). */
  series: SeriesView | null;
}
