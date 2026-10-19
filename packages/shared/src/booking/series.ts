import { z } from 'zod';

import { timeZoneSchema } from '../schemas/auth';
import { RECURRENCE_FREQS, RECURRING_LIMITS } from '../schemas/event-settings';
import type { RecurrenceFrequency } from '../schemas/event-settings';

/**
 * Phase 13 M5: recurring bookings. A series is the same wall time weekly or every other week, in
 * the host schedule's zone (or the event's fixed zone), booked all-or-nothing.
 */

const RFC_3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;
const instant = z.string().regex(RFC_3339, 'Use an ISO instant, like 2026-10-05T10:00:00Z');

/** `recurrence` of a booking body; the event's own settings decide what is allowed. */
export const recurrenceRequestSchema = z.strictObject({
  freq: z.enum(RECURRENCE_FREQS, { error: 'Choose weekly or every two weeks' }),
  count: z
    .int('Choose how many meetings')
    .min(RECURRING_LIMITS.minCount, 'Book at least 2 meetings')
    .max(RECURRING_LIMITS.maxCount, 'Book at most 24 meetings'),
});
export type RecurrenceRequest = z.infer<typeof recurrenceRequestSchema>;

/** `POST /public/series/:username/:eventSlug/preview`: which dates of a series are free. */
export const seriesPreviewRequestSchema = z.strictObject({
  startUtc: instant,
  durationMin: z.int().min(1).max(1440),
  /** The invitee's zone (how the dates are shown). */
  timeZone: timeZoneSchema,
  recurrence: recurrenceRequestSchema,
});
export type SeriesPreviewRequest = z.infer<typeof seriesPreviewRequestSchema>;

/** Why one date of a series cannot be booked. */
export type SeriesRefusal = 'taken' | 'held' | 'limit' | 'unavailable' | 'rule';

export interface SeriesPreviewOccurrence {
  index: number;
  startUtc: string;
  endUtc: string;
  /** The wall time did not exist that day (spring forward): it moved to the clock change. */
  shifted: boolean;
  available: boolean;
  reason: SeriesRefusal | null;
}

export interface SeriesPreview {
  /** The zone the series keeps its wall time in. */
  zone: string;
  occurrences: SeriesPreviewOccurrence[];
  /** Every date is free right now (booking re-checks them all). */
  bookable: boolean;
}

/** 409 `SERIES_CONFLICT` details: every date that refused (nothing was booked). */
export interface SeriesConflictDetails {
  conflicts: { index: number; startUtc: string; reason: SeriesRefusal }[];
}

/** One date of a series, as the invitee or owner sees it now. */
export interface SeriesOccurrenceView {
  index: number;
  /** The booking that holds it now (a moved one: its new booking). */
  uid: string;
  startUtc: string;
  endUtc: string;
  status: 'PENDING' | 'CONFIRMED' | 'CANCELLED' | 'RESCHEDULED' | 'DECLINED' | 'EXPIRED';
  /** Rescheduled away from the rule's date (detached). */
  moved: boolean;
}

export interface SeriesView {
  freq: RecurrenceFrequency;
  count: number;
  /** The zone the series keeps its wall time in. */
  timeZone: string;
  status: 'ACTIVE' | 'CANCELLED';
  occurrences: SeriesOccurrenceView[];
  /** Upcoming occurrences that may still be cancelled ("cancel all future"). */
  upcoming: number;
}

/** `POST /public/manage/:token/series/cancel`: one date of the series (by uid), or all future. */
export const seriesCancelSchema = z.discriminatedUnion('scope', [
  z.strictObject({
    scope: z.literal('one'),
    uid: z.string().min(1).max(64),
    reason: z.string().trim().max(1000, 'Use at most 1000 characters').optional(),
  }),
  z.strictObject({
    scope: z.literal('future'),
    reason: z.string().trim().max(1000, 'Use at most 1000 characters').optional(),
  }),
]);
export type SeriesCancel = z.infer<typeof seriesCancelSchema>;

/** What `seriesDatesOf` needs of each booking of a series (API rows and worker views alike). */
export interface SeriesMemberLike {
  /** The rule date it is (0-based); null for a detached (rescheduled) date. */
  occurrenceIndex: number | null;
  /** A detached date's original start. */
  recurrenceId: number | null;
  start: number;
  status: string;
}

/**
 * The rule's dates in order, each with the booking that holds it now: its own booking, or —
 * once it was rescheduled — the booking that replaced it (detached; the live one of its chain,
 * else the latest).
 */
export function seriesDatesOf<M extends SeriesMemberLike>(
  members: readonly M[],
): { rule: M; holder: M }[] {
  const holderOf = (rule: M): M => {
    if (rule.status !== 'RESCHEDULED') return rule;
    const moved = members
      .filter((member) => member.occurrenceIndex === null && member.recurrenceId === rule.start)
      .sort((a, b) => a.start - b.start);
    return moved.find((member) => member.status !== 'RESCHEDULED') ?? moved.at(-1) ?? rule;
  };
  return members
    .filter((member) => member.occurrenceIndex !== null)
    .sort((a, b) => (a.occurrenceIndex ?? 0) - (b.occurrenceIndex ?? 0))
    .map((rule) => ({ rule, holder: holderOf(rule) }));
}
