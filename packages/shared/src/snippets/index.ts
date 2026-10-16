import { z } from 'zod';

import type { TimeWindow } from '../links';
import { ianaTimeZone } from '../schemas/common';
import type { PublicEventPage } from '../schemas/public';

/**
 * Phase 11 M6 shared-availability snippets: the owner picks 3–5 free times of an event and pastes
 * them into any email; each time is a signed one-click `/q/:token` link to a prefilled confirm
 * step. Optionally the times are held for up to 24 h. A snippet books once (D9).
 */
export const SNIPPET_MIN_SLOTS = 3;
export const SNIPPET_MAX_SLOTS = 5;
/** Holds last at most this long (and never past the slot's start). */
export const SNIPPET_HOLD_HOURS = 24;

/** The booking body field that carries a snippet link token (never in a URL of the API). */
export const SHARE_SNIPPET_TOKEN_FIELD = 'shareSnippetToken';

const RFC_3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;
const instant = z.string().regex(RFC_3339, 'Use an ISO instant, like 2026-10-20T10:00:00Z');

export const snippetSlotSchema = z.strictObject({
  startUtc: instant,
  durationMin: z.int().min(5, 'At least 5 minutes').max(720, 'At most 12 hours'),
});

/**
 * `POST /share-snippets`. Cross-row rules (each time free right now, one of the event's
 * durations, in the future, not overlapping) are the API's: 400 / 409 naming the times.
 */
export const snippetCreateSchema = z.strictObject({
  eventTypeId: z.uuid('Choose an event type'),
  slots: z
    .array(snippetSlotSchema)
    .min(SNIPPET_MIN_SLOTS, `Pick at least ${String(SNIPPET_MIN_SLOTS)} times`)
    .max(SNIPPET_MAX_SLOTS, `Pick at most ${String(SNIPPET_MAX_SLOTS)} times`),
  /** The zone the email shows the times in. */
  timeZone: ianaTimeZone,
  /** Hold every time for up to 24 h (hidden from everyone else's booking pages). */
  hold: z.boolean().default(false),
});

export type SnippetCreate = z.output<typeof snippetCreateSchema>;
export type SnippetCreateInput = z.input<typeof snippetCreateSchema>;

/** `GET /share-snippets`: newest first, keyset paged. */
export const snippetsQuerySchema = z.strictObject({
  cursor: z.string().max(500).optional(),
});

export type SnippetsQuery = z.output<typeof snippetsQuerySchema>;

export const SNIPPET_STATES = ['active', 'booked', 'expired', 'revoked'] as const;
export type SnippetState = (typeof SNIPPET_STATES)[number];

/** Lifecycle state from the stored timestamps (epoch ms), as of `now`. */
export function snippetStateOf(
  snippet: { revokedAt: number | null; bookingId: string | null; expiresAt: number },
  now: number,
): SnippetState {
  if (snippet.revokedAt !== null) return 'revoked';
  if (snippet.bookingId !== null) return 'booked';
  if (snippet.expiresAt <= now) return 'expired';
  return 'active';
}

/** One signed link of a snippet. */
export interface SnippetLink {
  index: number;
  url: string;
  startUtc: string;
  endUtc: string;
}

/** One row of the owner's snippets. */
export interface SnippetView {
  id: string;
  eventTypeId: string;
  eventTitle: string;
  timeZone: string;
  state: SnippetState;
  /** Set when the times were held: the holds stop counting then (or at each start). */
  holdUntil: string | null;
  expiresAt: string;
  revokedAt: string | null;
  createdAt: string;
  booking: { uid: string } | null;
  links: SnippetLink[];
}

export interface SnippetsPage {
  items: SnippetView[];
  nextCursor: string | null;
}

/** `POST /share-snippets`: the links, and the email-safe HTML and plain text to paste. */
export interface CreatedSnippet {
  snippetId: string;
  links: SnippetLink[];
  html: string;
  text: string;
}

/**
 * What a `/q/:token` link finds: the time is still `available`; another booking or busy time
 * `taken` it; it has `past`; the snippet was already `used` for a booking (D9) or `revoked`.
 */
export const SNIPPET_SLOT_STATUSES = ['available', 'taken', 'past', 'used', 'revoked'] as const;
export type SnippetSlotStatus = (typeof SNIPPET_SLOT_STATUSES)[number];

export interface PublicSnippetInfo {
  slot: { index: number; startUtc: string; endUtc: string; durationMin: number };
  /** The zone the owner wrote the email in (the page starts in the viewer's own). */
  timeZone: string;
  status: SnippetSlotStatus;
  /** Up to three next free times of the event when the slot cannot be booked here. */
  alternatives: TimeWindow[];
  /** The event's own booking page ("see all times"). */
  eventUrl: string;
}

/** `GET /public/q/:token`: read-only (link scanners open every link); never books or holds. */
export interface PublicSnippetPage extends PublicEventPage {
  snippet: PublicSnippetInfo;
}
