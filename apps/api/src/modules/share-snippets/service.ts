import { randomUUID } from 'node:crypto';

import { z } from 'zod';

import { renderSnippetHtml, renderSnippetText } from '@scheduler/email-templates/snippet';
import { DAY_MS, fromIsoUtc, HOUR_MS, MINUTE_MS, toIsoUtc } from '@scheduler/scheduling';
import type { EpochMs } from '@scheduler/scheduling';
import { ErrorCode, SNIPPET_HOLD_HOURS, snippetStateOf } from '@scheduler/shared';
import type {
  CreatedSnippet,
  PublicEventPage,
  PublicSnippetPage,
  SlotsResponse,
  SnippetCreate,
  SnippetLink,
  SnippetSlotStatus,
  SnippetsPage,
  SnippetsQuery,
  SnippetState,
  SnippetView,
} from '@scheduler/shared';

import type { Clock } from '../../lib/clock';
import { AppError, fieldError, GoneError, NotFoundError } from '../../lib/errors';
import type { SlotEventType } from '../availability/repository';
import type { PreviewQuery } from '../availability/schemas';
import type { AvailabilityService, SlotCheck } from '../availability/service';
import type { DurableHoldService } from '../holds/durable.service';

import type { ShareSnippetRepository, SnippetWithContext } from './repository';
import { signSnippetToken, verifySnippetToken } from './signing';
import type { SnippetClaims, SnippetKeyring } from './signing';

const PAGE_SIZE = 50;
/** Times may be offered at most a year ahead. */
const MAX_AHEAD_MS = 365 * DAY_MS;
const HOLD_MS = SNIPPET_HOLD_HOURS * HOUR_MS;
/** "Pick another time": this many next free times of the event. */
const ALTERNATIVES = 3;

export interface ShareSnippetServiceDeps {
  repository: Pick<
    ShareSnippetRepository,
    'findShareableEvent' | 'create' | 'discard' | 'findById' | 'findOwned' | 'list' | 'revoke'
  >;
  availability: Pick<AvailabilityService, 'eventTypeFor' | 'check' | 'nextSlots' | 'eventSlots'>;
  holds: Pick<DurableHoldService, 'create' | 'releaseBySource' | 'activeFor'>;
  publicPages: { eventById(username: string, eventTypeId: string): Promise<PublicEventPage> };
  keyring: SnippetKeyring;
  clock: Clock;
  webUrl: string;
}

/** A snippet link resolved for a booking: its state is judged by the booking (after a replay). */
export interface ResolvedSnippet {
  id: string;
  index: number;
  state: SnippetState;
  /** The signed time: the booking must be exactly this. */
  slot: { start: EpochMs; durationMin: number };
  eventType: SlotEventType;
  username: string;
  slug: string;
}

const storedSlotsSchema = z.array(
  z.object({ startUtc: z.string(), endUtc: z.string(), durationMin: z.int().positive() }),
);

interface StoredSlot {
  start: EpochMs;
  end: EpochMs;
  durationMin: number;
}

/** The stored times; anything unreadable offers nothing (never more). */
function slotsOf(snippet: Pick<SnippetWithContext, 'slots'>): StoredSlot[] {
  const parsed = storedSlotsSchema.safeParse(snippet.slots);
  return parsed.success
    ? parsed.data.map((slot) => ({
        start: fromIsoUtc(slot.startUtc),
        end: fromIsoUtc(slot.endUtc),
        durationMin: slot.durationMin,
      }))
    : [];
}

/** Tampered, unknown or expired: one answer; an expired link still points at the event page. */
const invalidLink = (eventUrl?: string) =>
  new GoneError(ErrorCode.SNIPPET_INVALID, 'This link is no longer valid', {
    ...(eventUrl === undefined ? {} : { details: { eventUrl } }),
  });

const GONE: Record<Exclude<SnippetState, 'active'>, () => GoneError> = {
  booked: () => new GoneError(ErrorCode.LINK_USED, 'A time from this email was already booked'),
  expired: () => new GoneError(ErrorCode.LINK_EXPIRED, 'This link has expired'),
  revoked: () => new GoneError(ErrorCode.LINK_REVOKED, 'This link is no longer valid'),
};

/** The 410 for a snippet that can no longer book (Phase 11: LINK_USED / EXPIRED / REVOKED). */
export const snippetGone = (state: Exclude<SnippetState, 'active'>): GoneError => GONE[state]();

const unavailableReason = (outcome: Exclude<SlotCheck, 'ok'>): string =>
  typeof outcome === 'object' ? 'rule' : outcome;

const cursorSchema = z.strictObject({ c: z.int().nonnegative(), id: z.uuid() });

const encodeCursor = (snippet: { createdAt: EpochMs; id: string }) =>
  Buffer.from(JSON.stringify({ c: snippet.createdAt, id: snippet.id })).toString('base64url');

function decodeCursor(raw: string): { createdAt: EpochMs; id: string } {
  let parsed: z.ZodSafeParseResult<z.infer<typeof cursorSchema>>;
  try {
    parsed = cursorSchema.safeParse(JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')));
  } catch {
    parsed = cursorSchema.safeParse(null);
  }
  if (!parsed.success)
    throw fieldError(['cursor'], 'This page link is no longer valid; start again', 'query');
  return { createdAt: parsed.data.c, id: parsed.data.id };
}

/**
 * The requested times, sorted: one of the event's durations (the same for all), in the future,
 * within a year, never overlapping. 400 on the first problem.
 */
function slotRanges(input: SnippetCreate, durations: readonly number[], now: EpochMs) {
  const [first] = input.slots;
  if (first === undefined) throw fieldError(['slots'], 'Pick at least one time');
  if (!durations.includes(first.durationMin))
    throw fieldError(['slots'], 'Use one of the event’s durations');
  if (input.slots.some((slot) => slot.durationMin !== first.durationMin))
    throw fieldError(['slots'], 'Every time must be the same length');
  const durationMs = first.durationMin * MINUTE_MS;
  const starts = input.slots.map((slot) => fromIsoUtc(slot.startUtc)).sort((a, b) => a - b);
  for (const [index, start] of starts.entries()) {
    if (start <= now) throw fieldError(['slots'], 'Pick times that have not started yet');
    if (start + durationMs > now + MAX_AHEAD_MS)
      throw fieldError(['slots'], 'Pick times within a year');
    const previous = starts[index - 1];
    if (previous !== undefined && start < previous + durationMs)
      throw fieldError(['slots'], 'Times must not overlap');
  }
  return starts.map((start) => ({
    start,
    end: start + durationMs,
    durationMin: first.durationMin,
  }));
}

/**
 * Phase 11 M6 shared-availability snippets. The owner picks 3–5 free times; each becomes a signed
 * `/q/:token` link (see signing.ts) in email-safe HTML and plain text. Optional holds keep the
 * times for up to 24 h. The public page is read-only; the booking service books (once: D9).
 */
export function createShareSnippetService(deps: ShareSnippetServiceDeps) {
  const { repository, availability, clock, keyring } = deps;
  const base = deps.webUrl.replace(/\/$/, '');
  const eventUrlOf = (snippet: { ownerUsername: string; eventSlug: string }) =>
    `${base}/${encodeURIComponent(snippet.ownerUsername)}/${encodeURIComponent(snippet.eventSlug)}`;
  const linkUrl = (claims: SnippetClaims) => `${base}/q/${signSnippetToken(claims, keyring)}`;

  /** Links are deterministic for a key: the list can show them again without storing tokens. */
  const linksOf = (snippet: SnippetWithContext): SnippetLink[] =>
    slotsOf(snippet).map((slot, index) => ({
      index,
      url: linkUrl({ snippetId: snippet.id, index, expiresAt: snippet.expiresAt }),
      startUtc: toIsoUtc(slot.start),
      endUtc: toIsoUtc(slot.end),
    }));

  const viewOf = (snippet: SnippetWithContext, now: EpochMs): SnippetView => ({
    id: snippet.id,
    eventTypeId: snippet.eventTypeId,
    eventTitle: snippet.eventTitle,
    timeZone: snippet.timeZone,
    state: snippetStateOf(snippet, now),
    holdUntil: snippet.holdUntil === null ? null : toIsoUtc(snippet.holdUntil),
    expiresAt: toIsoUtc(snippet.expiresAt),
    revokedAt: snippet.revokedAt === null ? null : toIsoUtc(snippet.revokedAt),
    createdAt: toIsoUtc(snippet.createdAt),
    booking: snippet.bookingUid === null ? null : { uid: snippet.bookingUid },
    links: linksOf(snippet),
  });

  async function owned(ownerId: string, id: string): Promise<SnippetWithContext> {
    const snippet = await repository.findOwned(ownerId, id);
    if (snippet === null) throw new NotFoundError('Snippet not found');
    return snippet;
  }

  async function shareableEventType(ownerId: string, eventTypeId: string, part: 'body' | 'query') {
    const event = await repository.findShareableEvent(ownerId, eventTypeId);
    const eventType = event === null ? null : await availability.eventTypeFor(ownerId, eventTypeId);
    if (event === null || eventType === null)
      throw fieldError(['eventTypeId'], 'Choose one of your active event types', part);
    return { event, eventType };
  }

  /** Every time must be bookable right now (busy time, bookings, holds, rules): else 409. */
  async function assertFree(eventType: SlotEventType, ranges: readonly StoredSlot[]) {
    const outcomes = await Promise.all(
      ranges.map(async (range) => ({
        range,
        outcome: await availability.check(eventType, range.start, range.durationMin),
      })),
    );
    const unavailable = outcomes.filter(({ outcome }) => outcome !== 'ok');
    if (unavailable.length === 0) return;
    throw new AppError(ErrorCode.SLOT_UNAVAILABLE, 409, 'Some of these times are not free', {
      details: {
        unavailable: unavailable.map(({ range, outcome }) => ({
          startUtc: toIsoUtc(range.start),
          reason: unavailableReason(outcome as Exclude<SlotCheck, 'ok'>),
        })),
      },
    });
  }

  /** The link's snippet and time, or 410 SNIPPET_INVALID; `expired` comes back to the caller. */
  async function resolve(token: string, now: EpochMs) {
    const verified = verifySnippetToken(token, keyring, now);
    // A bad signature never reaches the database.
    if (!verified.ok && verified.reason === 'invalid') throw invalidLink();
    const { claims } = verified;
    const snippet = await repository.findById(claims.snippetId);
    const slot = snippet === null ? undefined : slotsOf(snippet)[claims.index];
    if (snippet === null || slot === undefined) throw invalidLink();
    return { snippet, slot, index: claims.index, expired: !verified.ok };
  }

  async function eventTypeOf(snippet: SnippetWithContext): Promise<SlotEventType> {
    const eventType = await availability.eventTypeFor(snippet.ownerId, snippet.eventTypeId);
    if (eventType === null) throw invalidLink();
    return eventType;
  }

  /** Whether the time can still be booked through this link (this snippet's own holds aside). */
  async function statusOf(
    snippet: SnippetWithContext,
    slot: StoredSlot,
    eventType: SlotEventType,
    now: EpochMs,
  ): Promise<SnippetSlotStatus> {
    if (snippet.revokedAt !== null) return 'revoked';
    if (snippet.bookingId !== null) return 'used';
    if (slot.start <= now) return 'past';
    const own = (await deps.holds.activeFor(snippet.ownerId, slot))
      .filter((hold) => hold.source === 'SNIPPET' && hold.sourceId === snippet.id)
      .map((hold) => hold.id);
    const outcome = await availability.check(eventType, slot.start, slot.durationMin, {
      excludeHoldIds: own,
    });
    return outcome === 'ok' ? 'available' : 'taken';
  }

  return {
    /**
     * `POST /share-snippets`. Every time must be free right now; with `hold`, each is held until
     * min(now + 24 h, its start) (all or nothing, re-checked under the host lock). A refusal
     * undoes the create. The links expire at the latest start.
     */
    async create(ownerId: string, input: SnippetCreate): Promise<CreatedSnippet> {
      const now = clock.now();
      const { event, eventType } = await shareableEventType(ownerId, input.eventTypeId, 'body');
      const ranges = slotRanges(input, eventType.durations, now);
      await assertFree(eventType, ranges);

      const expiresAt = Math.max(...ranges.map((range) => range.start));
      const holdUntil = input.hold ? Math.min(now + HOLD_MS, expiresAt) : null;
      const id = randomUUID();
      const snippet = await repository.create({
        id,
        ownerId,
        eventTypeId: event.id,
        slots: ranges.map((range) => ({
          startUtc: toIsoUtc(range.start),
          endUtc: toIsoUtc(range.end),
          durationMin: range.durationMin,
        })),
        timeZone: input.timeZone,
        holdUntil,
        expiresAt,
      });
      if (holdUntil !== null) {
        try {
          await deps.holds.create(
            ownerId,
            ranges.map((range, index) => ({
              source: 'SNIPPET' as const,
              sourceId: id,
              optionRef: String(index),
              range: { start: range.start, end: range.end },
              // Holds end by themselves (no job needed): at the deadline or the time itself.
              expiresAt: Math.min(holdUntil, range.start),
            })),
          );
        } catch (error) {
          await repository.discard(ownerId, id);
          throw error;
        }
      }

      const links = linksOf(snippet);
      const email = {
        eventTitle: event.title,
        durationMin: ranges[0]?.durationMin ?? eventType.defaultDuration,
        timeZone: input.timeZone,
        eventUrl: eventUrlOf(snippet),
        slots: links,
      };
      return {
        snippetId: id,
        links,
        html: renderSnippetHtml(email),
        text: renderSnippetText(email),
      };
    },

    /** `GET /share-snippets/slots`: the event's free starts for the picker (holds already out). */
    async freeSlots(ownerId: string, query: PreviewQuery): Promise<SlotsResponse> {
      const { eventType } = await shareableEventType(ownerId, query.eventTypeId, 'query');
      return availability.eventSlots(eventType, query);
    },

    async list(ownerId: string, query: SnippetsQuery): Promise<SnippetsPage> {
      const now = clock.now();
      const rows = await repository.list(ownerId, {
        after: query.cursor === undefined ? undefined : decodeCursor(query.cursor),
        limit: PAGE_SIZE,
      });
      const page = rows.slice(0, PAGE_SIZE);
      const last = page.at(-1);
      return {
        items: page.map((snippet) => viewOf(snippet, now)),
        nextCursor: rows.length > PAGE_SIZE && last !== undefined ? encodeCursor(last) : null,
      };
    },

    /**
     * `POST /share-snippets/:id/revoke`: every link falls back to "pick another time" and the
     * holds are released. Idempotent once revoked; a booked snippet stays booked (409).
     */
    async revoke(ownerId: string, id: string): Promise<SnippetView> {
      const snippet = await owned(ownerId, id);
      const now = clock.now();
      if (snippet.revokedAt === null) {
        if (snippet.bookingId !== null || !(await repository.revoke(ownerId, id, now))) {
          throw new AppError(
            ErrorCode.CONFLICT,
            409,
            'A time from this snippet was already booked',
          );
        }
      }
      await deps.holds.releaseBySource(ownerId, 'SNIPPET', id);
      return viewOf(await owned(ownerId, id), now);
    },

    /**
     * `GET /public/q/:token`. Read-only: mail scanners and link previews open every link, so this
     * never books, holds or consumes anything. A time that cannot be booked here comes back with
     * the event's next free times.
     */
    async page(token: string): Promise<PublicSnippetPage> {
      const now = clock.now();
      const { snippet, slot, index, expired } = await resolve(token, now);
      if (!snippet.eventLive) throw invalidLink();
      if (expired) throw invalidLink(eventUrlOf(snippet));
      const eventType = await eventTypeOf(snippet);
      const status = await statusOf(snippet, slot, eventType, now);
      const [page, next] = await Promise.all([
        deps.publicPages.eventById(snippet.ownerUsername, snippet.eventTypeId),
        status === 'available'
          ? Promise.resolve([])
          : availability.nextSlots(eventType, now, slot.durationMin, ALTERNATIVES),
      ]);
      return {
        ...page,
        snippet: {
          slot: {
            index,
            startUtc: toIsoUtc(slot.start),
            endUtc: toIsoUtc(slot.end),
            durationMin: slot.durationMin,
          },
          timeZone: snippet.timeZone,
          status,
          alternatives: next.map((item) => ({
            startUtc: toIsoUtc(item.start),
            endUtc: toIsoUtc(item.end),
          })),
          eventUrl: eventUrlOf(snippet),
        },
      };
    },

    /** For the booking service: 410 SNIPPET_INVALID when unknown; the state is the booking's. */
    async resolveForBooking(token: string): Promise<ResolvedSnippet> {
      const now = clock.now();
      const { snippet, slot, index } = await resolve(token, now);
      const state = snippetStateOf(snippet, now);
      if (state === 'active' && !snippet.eventLive) throw invalidLink();
      return {
        id: snippet.id,
        index,
        state,
        slot: { start: slot.start, durationMin: slot.durationMin },
        eventType: await eventTypeOf(snippet),
        username: snippet.ownerUsername,
        slug: snippet.eventSlug,
      };
    },
  };
}

export type ShareSnippetService = ReturnType<typeof createShareSnippetService>;
