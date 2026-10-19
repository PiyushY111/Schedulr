import { z } from 'zod';

import { isoDate } from '../schemas/common';

import type { BookingLocationView } from './create-request';
import type { SeriesView } from './series';

/** `pending`: Phase 12 M2 requests waiting for the owner's approval. */
export const BOOKING_TABS = ['upcoming', 'past', 'cancelled', 'pending'] as const;
export type BookingTab = (typeof BOOKING_TABS)[number];

export const MAX_BOOKINGS_PAGE = 100;
export const DEFAULT_BOOKINGS_PAGE = 25;

/** `GET /bookings`: dates are in the owner's zone, `q` searches attendee name/email or a uid. */
export const ownerBookingsQuerySchema = z.strictObject({
  tab: z.enum(BOOKING_TABS).default('upcoming'),
  eventTypeId: z.uuid('Choose one of your event types').optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  q: z
    .string()
    .trim()
    .min(2, 'Type at least 2 characters')
    .max(100, 'Use at most 100 characters')
    .optional(),
  /** Phase 9 M3: only bookings whose Google event was moved or deleted outside the app. */
  needsAttention: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
  cursor: z.string().max(500).optional(),
  limit: z.coerce.number().int().min(1).max(MAX_BOOKINGS_PAGE).default(DEFAULT_BOOKINGS_PAGE),
});

export type OwnerBookingsQuery = z.output<typeof ownerBookingsQuerySchema>;

export const bookingNotesSchema = z.strictObject({
  ownerNotes: z.string().max(5000, 'Use at most 5000 characters').nullable(),
});

export const ownerCancelSchema = z.strictObject({
  reason: z.string().trim().max(1000, 'Use at most 1000 characters').optional(),
  /** Phase 13 M5: a series booking — this date only, or it and every later one. */
  scope: z.enum(['one', 'future']).default('one'),
});

/** Phase 9 M3: the owner's answer to a needs-attention flag. */
export const ATTENTION_ACTIONS = ['keep', 'cancel', 'dismiss'] as const;
export type AttentionAction = (typeof ATTENTION_ACTIONS)[number];
export const resolveAttentionSchema = z.strictObject({ action: z.enum(ATTENTION_ACTIONS) });

/** Phase 9 M3: the booking's Google event was moved or deleted outside the app. */
export interface BookingAttention {
  reason: 'moved' | 'deleted';
  at: string;
  /** Where Google has the event now (moved only). */
  googleStartUtc: string | null;
  googleEndUtc: string | null;
}

export interface BookingListItem {
  uid: string;
  status: 'PENDING' | 'CONFIRMED' | 'CANCELLED' | 'RESCHEDULED' | 'DECLINED' | 'EXPIRED';
  title: string;
  eventTypeId: string;
  startUtc: string;
  endUtc: string;
  durationMin: number;
  invitee: { name: string; email: string; timeZone: string };
  guestCount: number;
  location: BookingLocationView;
  cancelledAt: string | null;
  cancelledBy: 'owner' | 'invitee' | null;
  /** Phase 7: the latest problem delivering mail to an attendee (owner badge), or null. */
  emailIssue: { kind: BookingEmailIssue; at: string } | null;
  /** Phase 9 M3: set when the owner must decide about a change made in Google. */
  needsAttention: BookingAttention | null;
  /**
   * Phase 12: a group session's seats (`invitee` is then its first active attendee); null for
   * any other booking.
   */
  seats: { limit: number; taken: number } | null;
  /**
   * Phase 12 M2: when the request expires — a PENDING booking, or the earliest pending attendee of
   * a group session; null when nothing waits for the owner.
   */
  approvalExpiresAt: string | null;
  /** Phase 12 M2: group attendees waiting for approval (0 for any other booking). */
  pendingCount: number;
}

/** Phase 12: one person's place; only CONFIRMED and PENDING hold a seat. */
export type AttendeeStatus = 'CONFIRMED' | 'PENDING' | 'CANCELLED' | 'DECLINED' | 'EXPIRED';

export type BookingEmailIssue = 'BOUNCED' | 'COMPLAINED' | 'SUPPRESSED' | 'FAILED';

/** One email about the booking (read-only; the full log is Phase 10). */
export interface BookingEmailView {
  id: string;
  template: string;
  to: string;
  status:
    | 'QUEUED'
    | 'SENDING'
    | 'DEFERRED'
    | 'SENT'
    | 'BOUNCED'
    | 'COMPLAINED'
    | 'FAILED'
    | 'SUPPRESSED'
    | 'CANCELLED';
  createdAt: string;
  sentAt: string | null;
  /** The newest timeline entry, e.g. the bounce reason. */
  lastEvent: { type: string; at: string; summary: string | null } | null;
}

export interface BookingDetail extends BookingListItem {
  /**
   * `id`, `noShow`: Phase 10 M3 (mark no-show per attendee after the start). `status`: Phase 12
   * (a group attendee who gave up their seat stays listed as CANCELLED).
   */
  attendees: {
    id: string;
    name: string;
    email: string;
    isGuest: boolean;
    noShow: boolean;
    status: AttendeeStatus;
  }[];
  /** `attendeeId`: Phase 12, whose answer in a group session (null otherwise). */
  answers: { label: string; value: unknown; attendeeId: string | null }[];
  meetingUrl: string | null;
  ownerNotes: string | null;
  cancelReason: string | null;
  /** Every row of the reschedule chain, oldest first. */
  chain: { uid: string; status: BookingListItem['status']; startUtc: string; endUtc: string }[];
  /** History of the whole chain, oldest first. */
  history: { type: string; actor: string; at: string; detail: unknown }[];
  /** Emails about any booking of the chain, newest first. */
  emails: BookingEmailView[];
  /** Phase 11 M2: the single-use link it was booked through ("create a new link", D3). */
  singleUseLinkId: string | null;
  /** Phase 13 M3: who hosts it (the organizer: the assigned host of a round-robin booking). */
  host: { userId: string; name: string };
  /** Phase 13 M3: a live, upcoming round-robin booking the owner may move to another host. */
  reassignable: boolean;
  /** Phase 13 M5: the series it belongs to (null: a single booking). */
  series: SeriesView | null;
}

/** Phase 13 M3 `POST /bookings/:uid/reassign`: a chosen host, or the next one by round robin. */
export const bookingReassignSchema = z.strictObject({ userId: z.uuid().optional() });
export type BookingReassign = z.infer<typeof bookingReassignSchema>;

/**
 * Phase 9 M9 `POST /bookings`: the owner books someone from the calendar. The rest of the body
 * is the public booking body (`bookingRequestSchemaFor` of that event type).
 */
export const ownerBookingMetaSchema = z.object({
  eventTypeId: z.uuid('Choose an event type'),
  /** The owner confirmed "Book anyway": rules, hours and busy time do not refuse. */
  override: z.boolean().optional(),
});

/** Why an owner booking needs "Book anyway" (409 `SLOT_UNAVAILABLE`, `details.overridable`). */
export const OWNER_BOOKING_REFUSALS = [
  'GLOBAL_RULE',
  'OUTSIDE_AVAILABILITY',
  'EVENT_LIMIT',
  'BUSY',
  /** Phase 11 (D7): a poll or shared-availability snippet holds this time. */
  'HELD',
] as const;
export type OwnerBookingRefusal = (typeof OWNER_BOOKING_REFUSALS)[number];

export interface OwnerBookingRefusalDetails {
  overridable: true;
  reason: OwnerBookingRefusal;
  /** The rule that refused, for `GLOBAL_RULE` (or `VACATION` / `PAUSED`). */
  rule?: string;
}
