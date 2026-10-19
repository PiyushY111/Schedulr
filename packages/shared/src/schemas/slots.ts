import { z } from 'zod';

import { isoDate } from './common';

/**
 * One bookable slot; instants are RFC 3339 UTC (`2026-10-05T03:30:00Z`). `seatsLeft`: Phase 12,
 * GROUP events only (never 0: full sessions are not offered).
 */
export const slotSchema = z.object({
  start: z.string(),
  end: z.string(),
  seatsLeft: z.number().int().positive().optional(),
});

/** Why a day has no slots, for the owner preview only (Phase 9 M5): pause, vacation or a rule. */
export const UNAVAILABLE_REASONS = [
  'PAUSED',
  'VACATION',
  'MAX_MEETINGS_PER_DAY',
  'MAX_MEETINGS_PER_WEEK',
  'MAX_MEETING_HOURS_PER_DAY',
  'MEETING_FREE_WEEKDAYS',
  'FOCUS_BLOCK',
  'MIN_GAP',
] as const;

export type UnavailableReason = (typeof UNAVAILABLE_REASONS)[number];

/**
 * `GET /public/:username/:eventSlug/slots` and the owner preview. Days are dates in `timeZone`
 * (the invitee's); days without slots are left out.
 */
export const slotsResponseSchema = z.object({
  timeZone: z.string(),
  duration: z.number().int().positive(),
  days: z.array(z.object({ date: isoDate, slots: z.array(slotSchema) })),
  /**
   * Owner preview only: days the owner-wide stage emptied, and why. Never on public slots
   * (a visitor learns nothing about the owner's rules).
   */
  unavailable: z.array(z.object({ date: isoDate, reason: z.enum(UNAVAILABLE_REASONS) })).optional(),
  /**
   * Phase 13 M6, public slots of events with a waitlist: times that would be offered but are
   * taken (a booking, a full session, a held offer, a full day), by day. A day here without
   * `days` entries is a full day.
   */
  full: z
    .array(
      z.object({ date: isoDate, slots: z.array(z.object({ start: z.string(), end: z.string() })) }),
    )
    .optional(),
});

export type Slot = z.infer<typeof slotSchema>;
export type SlotsResponse = z.infer<typeof slotsResponseSchema>;

/** The longest `from`–`to` span one request may ask for (both ends inclusive). */
export const MAX_SLOTS_RANGE_DAYS = 45;
