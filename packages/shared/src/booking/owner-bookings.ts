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
}
