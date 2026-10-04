import { z } from 'zod';

import { isoDate } from '../schemas/common';

import type { BookingLocationView } from './create-request';

export const BOOKING_TABS = ['upcoming', 'past', 'cancelled'] as const;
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
  status: 'PENDING' | 'CONFIRMED' | 'CANCELLED' | 'RESCHEDULED';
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
}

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
  attendees: { name: string; email: string; isGuest: boolean }[];
  answers: { label: string; value: unknown }[];
  meetingUrl: string | null;
  ownerNotes: string | null;
  cancelReason: string | null;
  /** Every row of the reschedule chain, oldest first. */
  chain: { uid: string; status: BookingListItem['status']; startUtc: string; endUtc: string }[];
  /** History of the whole chain, oldest first. */
  history: { type: string; actor: string; at: string; detail: unknown }[];
  /** Emails about any booking of the chain, newest first. */
  emails: BookingEmailView[];
}
