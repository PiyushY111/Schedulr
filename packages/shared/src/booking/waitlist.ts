import { z } from 'zod';

import { timeZoneSchema } from '../schemas/auth';
import { isoDate } from '../schemas/common';

import { EMAIL_MAX, NAME_MAX } from './build-booking-schema';

/**
 * Phase 13 M6: waiting for a full time (or any time on a full day). When one frees up, the first
 * person waiting gets a 30-minute claim link; then the next.
 */

/** `POST /public/bookings` with this field books through a waitlist offer (Phase 13 M6). */
export const WAITLIST_TOKEN_FIELD = 'waitlistToken';

/** How long an offer can be claimed. */
export const WAITLIST_OFFER_MINUTES = 30;

const RFC_3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;
const instant = z.string().regex(RFC_3339, 'Use an ISO instant, like 2026-10-05T10:00:00Z');

export const waitlistTargetSchema = z.discriminatedUnion(
  'type',
  [
    z.strictObject({ type: z.literal('SLOT'), startUtc: instant }),
    /** A date in the joiner's zone (`timeZone`): any freed time that day is offered. */
    z.strictObject({ type: z.literal('DAY'), date: isoDate }),
  ],
  { error: 'Choose a time or a day to wait for' },
);
export type WaitlistTargetInput = z.infer<typeof waitlistTargetSchema>;

/** `POST /public/waitlist/:username/:eventSlug` (the bot check travels beside it). */
export const waitlistJoinSchema = z.strictObject({
  target: waitlistTargetSchema,
  durationMin: z.int().min(1).max(1440),
  timeZone: timeZoneSchema,
  name: z.string().trim().min(1, 'Enter your name').max(NAME_MAX, 'Use a shorter name'),
  email: z
    .email('Enter a valid email address')
    .max(EMAIL_MAX, 'Use a shorter email address')
    .transform((email) => email.toLowerCase()),
});
export type WaitlistJoin = z.infer<typeof waitlistJoinSchema>;

export type WaitlistStatus = 'WAITING' | 'OFFERED' | 'CLAIMED' | 'EXPIRED' | 'LEFT';

/** What the target of an entry is, as the pages and emails show it. */
export type WaitlistTargetView =
  { type: 'SLOT'; startUtc: string; endUtc: string } | { type: 'DAY'; date: string };

/** 201 of a join: where the invitee is in the line. */
export interface WaitlistJoined {
  position: number;
  ahead: number;
  target: WaitlistTargetView;
}

/** `GET /public/waitlist/leave/:token`. */
export interface WaitlistLeaveView {
  status: WaitlistStatus;
  title: string;
  hostName: string;
  target: WaitlistTargetView;
  timeZone: string;
}

/**
 * `GET /public/w/:token`: an offer as its claim page shows it (reading never changes it). The
 * booking form books it with `waitlistToken`.
 */
export interface WaitlistOfferView {
  status: WaitlistStatus;
  /** The claim window's end (only meaningful while `OFFERED`). */
  expiresAt: string | null;
  /** The freed time held for this person. */
  slot: { startUtc: string; endUtc: string } | null;
  target: WaitlistTargetView;
  name: string;
  email: string;
  timeZone: string;
  durationMin: number;
  username: string;
  eventSlug: string;
}

/** The owner's waitlist of one event (`GET /event-types/:id/waitlist`). */
export interface WaitlistEntryView {
  id: string;
  target: WaitlistTargetView;
  position: number;
  status: WaitlistStatus;
  name: string;
  email: string;
  timeZone: string;
  createdAt: string;
  offerExpiresAt: string | null;
  offeredSlotUtc: string | null;
}
