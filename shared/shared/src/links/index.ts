import { z } from 'zod';

import { locationSchema } from '../locations';
import { endsAfter, isoDate } from '../schemas/common';
import type { PublicEventPage } from '../schemas/public';

/**
 * Phase 11 M2 single-use links: a private link to one event that books exactly once. Lifecycle
 * order when several apply: revoked > used > expired > active.
 */
export const LINK_STATES = ['active', 'used', 'expired', 'revoked'] as const;
export type LinkState = (typeof LINK_STATES)[number];

/** The booking body field that carries the link token (kept out of the URL and its logs). */
export const SINGLE_USE_TOKEN_FIELD = 'singleUseToken';

/** A link token: 32 random bytes, base64url (43 characters). */
export const LINK_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/** At most this far ahead for a link's dates and expiry (D: may exceed the rolling window). */
export const LINK_MAX_DAYS_AHEAD = 365;

const RFC_3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;

/** `POST /links` body. Dates are owner-local and inclusive; "in the future" is checked by the API. */
export const linkCreateSchema = z
  .strictObject({
    eventTypeId: z.uuid('Choose an event type'),
    label: z
      .string()
      .trim()
      .min(1, 'Add a label or leave it out')
      .max(120, 'Use at most 120 characters')
      .optional(),
    dateFrom: isoDate.optional(),
    dateTo: isoDate.optional(),
    expiresAt: z
      .string()
      .regex(RFC_3339, 'Use an ISO instant, like 2026-10-20T18:00:00Z')
      .optional(),
  })
  .refine(
    ({ dateFrom, dateTo }) => dateFrom === undefined || dateTo === undefined || dateTo >= dateFrom,
    { path: ['dateTo'], message: 'The last day must be on or after the first day' },
  );

export type LinkCreate = z.output<typeof linkCreateSchema>;

/** `GET /links` query: newest first, keyset paged. */
export const linksQuerySchema = z.strictObject({
  state: z.enum(LINK_STATES).optional(),
  eventTypeId: z.uuid().optional(),
  cursor: z.string().max(500).optional(),
});

export type LinksQuery = z.output<typeof linksQuerySchema>;

/** Phase 11 M3: at most this many hand-picked windows per one-off meeting. */
export const ONE_OFF_MAX_WINDOWS = 20;

const instant = z.string().regex(RFC_3339, 'Use an ISO instant, like 2026-10-20T10:00:00Z');

export const timeWindowSchema = z
  .strictObject({ startUtc: instant, endUtc: instant })
  .refine(({ startUtc, endUtc }) => endsAfter(startUtc, endUtc), {
    path: ['endUtc'],
    message: 'A window must end after it starts',
  });

export type TimeWindow = z.output<typeof timeWindowSchema>;

/**
 * `POST /one-off-meetings`: a single-use link with its own title, duration and place, bookable
 * only inside these windows (intersected with real availability). Window length, overlaps and
 * "in the future" are checked by the API, which merges touching windows.
 */
export const oneOffCreateSchema = z.strictObject({
  title: z.string().trim().min(1, 'Add a title').max(120, 'Use at most 120 characters'),
  durationMin: z.int().min(5, 'At least 5 minutes').max(720, 'At most 12 hours'),
  /** Null: the host shares the details later. */
  location: locationSchema.nullable(),
  windows: z
    .array(timeWindowSchema)
    .min(1, 'Pick at least one window')
    .max(ONE_OFF_MAX_WINDOWS, `Pick at most ${String(ONE_OFF_MAX_WINDOWS)} windows`),
  /** Settings (buffers, notice, questions…) come from this event; owner defaults otherwise. */
  baseEventTypeId: z.uuid().optional(),
  label: z.string().trim().min(1).max(120, 'Use at most 120 characters').optional(),
  expiresAt: instant.optional(),
});

export type OneOffCreate = z.output<typeof oneOffCreateSchema>;

/** Lifecycle state from the stored timestamps (epoch ms), as of `now`. */
export function linkStateOf(
  link: { revokedAt: number | null; usedAt: number | null; expiresAt: number | null },
  now: number,
): LinkState {
  if (link.revokedAt !== null) return 'revoked';
  if (link.usedAt !== null) return 'used';
  if (link.expiresAt !== null && link.expiresAt <= now) return 'expired';
  return 'active';
}

/** One row of the links manager. */
export interface SingleUseLinkView {
  id: string;
  /** Phase 11 M3: ONE_OFF links carry their own event (title, duration, place) and windows. */
  kind: 'SINGLE_USE' | 'ONE_OFF';
  /** ONE_OFF: the hand-picked windows. */
  windows: TimeWindow[] | null;
  eventTypeId: string;
  eventTitle: string;
  label: string | null;
  state: LinkState;
  dateFrom: string | null;
  dateTo: string | null;
  expiresAt: string | null;
  usedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
  /** The booking it made (owner booking detail is keyed by uid). */
  booking: { uid: string } | null;
}

/** `POST /links` and `POST /links/:id/duplicate`: the new link and its URL (shown once, copyable later). */
export interface CreatedLink extends SingleUseLinkView {
  url: string;
}

/** `POST /one-off-meetings`: the link, plus its windows ∩ the free time right now. */
export interface CreatedOneOff extends CreatedLink {
  /** Empty for a window: no free time in it right now (the UI warns). */
  effectiveWindows: TimeWindow[];
}

export interface LinksPage {
  items: SingleUseLinkView[];
  nextCursor: string | null;
}

/** What the invitee may know about the link itself. */
export interface PublicLinkInfo {
  label: string | null;
  dateFrom: string | null;
  dateTo: string | null;
  expiresAt: string | null;
}

/** `GET /public/links/:token`: the booking page in link mode. */
export interface PublicLinkPage extends PublicEventPage {
  link: PublicLinkInfo;
}
