import { randomUUID } from 'node:crypto';

import { z } from 'zod';

import {
  addDays,
  DAY_MS,
  fromIsoUtc,
  normalize,
  localDateOf,
  parseZone,
  startOfLocalDay,
  toIsoUtc,
} from '@scheduler/scheduling';
import type { EpochMs, Interval, LocalDate } from '@scheduler/scheduling';
import {
  ErrorCode,
  eventLocationsSchema,
  LINK_MAX_DAYS_AHEAD,
  linkStateOf,
  timeWindowSchema,
} from '@scheduler/shared';
import type {
  CreatedLink,
  CreatedOneOff,
  OneOffCreate,
  TimeWindow,
  LinkCreate,
  LinksPage,
  LinksQuery,
  LinkState,
  PublicEventPage,
  PublicLinkPage,
  SingleUseLinkView,
  SlotsResponse,
} from '@scheduler/shared';
import type { TokenCipher } from '@scheduler/shared/crypto';

import type { Clock } from '../../lib/clock';
import { AppError, fieldError, GoneError, NotFoundError } from '../../lib/errors';
import { decryptToken, encryptToken, generateToken, hashToken } from '../../lib/tokens';
import type { SlotEventType } from '../availability/repository';
import type { SlotsQuery } from '../availability/schemas';
import type { AvailabilityService, LinkScope } from '../availability/service';

import type { LinkWithContext, SingleUseLinkRepository } from './repository';

const PAGE_SIZE = 50;
const MAX_AHEAD_MS = LINK_MAX_DAYS_AHEAD * DAY_MS;

export interface SingleUseLinkServiceDeps {
  repository: Pick<
    SingleUseLinkRepository,
    | 'create'
    | 'createOneOff'
    | 'hiddenEventOf'
    | 'retireHiddenEvent'
    | 'findLinkableEvent'
    | 'findByTokenHash'
    | 'findById'
    | 'list'
    | 'revoke'
  >;
  availability: Pick<AvailabilityService, 'eventTypeFor' | 'linkSlots' | 'freeSlotsIn'>;
  publicPages: { eventById(username: string, eventTypeId: string): Promise<PublicEventPage> };
  cipher: Pick<TokenCipher, 'encrypt' | 'decrypt'>;
  clock: Clock;
  webUrl: string;
  /** Phase 11 M3: whether a Google Meet location can be added right now (as for event types). */
  meetReady?: (ownerId: string) => Promise<boolean>;
}

/** A link resolved for a booking: its state is judged by the booking (after an idempotent replay). */
export interface ResolvedLink {
  id: string;
  state: LinkState;
  eventType: SlotEventType;
  username: string;
  slug: string;
  scope: LinkScope;
}

/** One message per miss: unknown, malformed, or the event is gone. */
const notFound = () => new NotFoundError('This link does not exist');

const GONE: Record<Exclude<LinkState, 'active'>, () => GoneError> = {
  used: () => new GoneError(ErrorCode.LINK_USED, 'This link has already been used'),
  expired: () => new GoneError(ErrorCode.LINK_EXPIRED, 'This link has expired'),
  revoked: () => new GoneError(ErrorCode.LINK_REVOKED, 'This link is no longer valid'),
};

/** The 410 for a link that can no longer book (Phase 11: LINK_USED / EXPIRED / REVOKED). */
export const linkGone = (state: Exclude<LinkState, 'active'>): GoneError => GONE[state]();

const tokenPlace = (id: string) => ({ kind: 'single-use-link', id }) as const;

const cursorSchema = z.strictObject({ c: z.int().nonnegative(), id: z.uuid() });

const encodeCursor = (link: { createdAt: EpochMs; id: string }) =>
  Buffer.from(JSON.stringify({ c: link.createdAt, id: link.id })).toString('base64url');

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
 * The instants a link allows, from its owner-local dates: `[first day 00:00, day after last
 * 00:00)`. Without dates the event's own window applies (null). One side alone is open-ended,
 * capped a year past the first day.
 */
export function linkBounds(
  link: { dateFrom: string | null; dateTo: string | null },
  ownerTimeZone: string,
): Interval | null {
  if (link.dateFrom === null && link.dateTo === null) return null;
  const zone = parseZone(ownerTimeZone);
  const start = link.dateFrom === null ? 0 : startOfLocalDay(link.dateFrom as LocalDate, zone);
  const end =
    link.dateTo === null
      ? start + MAX_AHEAD_MS
      : startOfLocalDay(addDays(link.dateTo as LocalDate, 1), zone);
  return { start, end };
}

/** One-off windows longer than this are refused (one slots computation covers a window). */
const MAX_WINDOW_MS = 31 * DAY_MS;

const storedWindowsSchema = z.array(timeWindowSchema);

/** A one-off's stored windows; anything unreadable offers nothing (never more). */
function windowsOf(link: Pick<LinkWithContext, 'kind' | 'windows'>): Interval[] {
  if (link.kind !== 'ONE_OFF') return [];
  const parsed = storedWindowsSchema.safeParse(link.windows);
  return parsed.success
    ? parsed.data.map((window) => ({
        start: fromIsoUtc(window.startUtc),
        end: fromIsoUtc(window.endUtc),
      }))
    : [];
}

const toWindow = (interval: Interval): TimeWindow => ({
  startUtc: toIsoUtc(interval.start),
  endUtc: toIsoUtc(interval.end),
});

const scopeOf = (link: LinkWithContext): LinkScope =>
  link.kind === 'ONE_OFF'
    ? { id: link.id, bounds: null, windows: windowsOf(link), allowFocusBlocks: true }
    : {
        id: link.id,
        bounds: linkBounds(link, link.ownerTimeZone),
        windows: null,
        allowFocusBlocks: true,
      };

const meetNotReady = () =>
  new AppError(
    ErrorCode.GOOGLE_NOT_CONNECTED,
    400,
    'Connect Google Calendar and choose a booking calendar before using Google Meet',
  );

/**
 * One-off windows: each in the future, within a year, at most a month long and at least as long
 * as the meeting; sorted, never overlapping, touching ones merged. 400 on the first problem.
 */
export function normalizeWindows(
  windows: readonly TimeWindow[],
  durationMin: number,
  now: EpochMs,
): Interval[] {
  const parsed = windows.map((window) => ({
    start: fromIsoUtc(window.startUtc),
    end: fromIsoUtc(window.endUtc),
  }));
  for (const { start, end } of parsed) {
    if (start < now) throw fieldError(['windows'], 'Pick windows that have not started yet');
    if (end > now + MAX_AHEAD_MS)
      throw fieldError(['windows'], `Pick windows within ${String(LINK_MAX_DAYS_AHEAD)} days`);
    if (end - start < durationMin * 60_000)
      throw fieldError(['windows'], 'Each window must be at least as long as the meeting');
    if (end - start > MAX_WINDOW_MS)
      throw fieldError(['windows'], 'Each window can be at most 31 days long');
  }
  const sorted = [...parsed].sort((a, b) => a.start - b.start);
  const merged: Interval[] = [];
  for (const window of sorted) {
    const last = merged.at(-1);
    if (last === undefined || window.start > last.end) {
      merged.push(window);
      continue;
    }
    if (window.start < last.end) throw fieldError(['windows'], 'Windows must not overlap');
    // Touching windows are one stretch of time.
    merged[merged.length - 1] = { ...last, end: window.end };
  }
  return merged;
}

const isoOrNull = (ms: EpochMs | null) => (ms === null ? null : toIsoUtc(ms));

/**
 * Phase 11 M2 single-use links. The token is shown to the owner (and copyable again: D2, stored
 * encrypted); lookups use its sha256 only. Booking through a link happens in the booking service,
 * which consumes the link inside its transaction.
 */
export function createSingleUseLinkService(deps: SingleUseLinkServiceDeps) {
  const { repository, clock } = deps;
  const urlOf = (token: string) => `${deps.webUrl.replace(/\/$/, '')}/l/${token}`;

  const viewOf = (link: LinkWithContext, now: EpochMs): SingleUseLinkView => ({
    id: link.id,
    kind: link.kind,
    windows: link.kind === 'ONE_OFF' ? windowsOf(link).map(toWindow) : null,
    eventTypeId: link.eventTypeId,
    eventTitle: link.eventTitle,
    label: link.label,
    state: linkStateOf(link, now),
    dateFrom: link.dateFrom,
    dateTo: link.dateTo,
    expiresAt: isoOrNull(link.expiresAt),
    usedAt: isoOrNull(link.usedAt),
    revokedAt: isoOrNull(link.revokedAt),
    createdAt: toIsoUtc(link.createdAt),
    booking: link.bookingUid === null ? null : { uid: link.bookingUid },
  });

  async function owned(ownerId: string, id: string): Promise<LinkWithContext> {
    const link = await repository.findById(ownerId, id);
    if (link === null) throw new NotFoundError('Link not found');
    return link;
  }

  /** Dates must reach today or later and stay within a year; expiry likewise (owner clock). */
  function checkDates(input: LinkCreate, ownerTimeZone: string, now: EpochMs): EpochMs | null {
    const today = localDateOf(now, parseZone(ownerTimeZone));
    const lastAllowed = addDays(today, LINK_MAX_DAYS_AHEAD);
    if (input.dateTo !== undefined && input.dateTo < today)
      throw fieldError(['dateTo'], 'The last day has already passed');
    for (const field of ['dateFrom', 'dateTo'] as const) {
      const value = input[field];
      if (value !== undefined && value > lastAllowed)
        throw fieldError([field], `Choose a day within ${String(LINK_MAX_DAYS_AHEAD)} days`);
    }
    if (input.expiresAt !== undefined) {
      const expiresAt = fromIsoUtc(input.expiresAt);
      if (expiresAt <= now) throw fieldError(['expiresAt'], 'The expiry must be in the future');
      if (expiresAt > now + MAX_AHEAD_MS)
        throw fieldError(
          ['expiresAt'],
          `Choose an expiry within ${String(LINK_MAX_DAYS_AHEAD)} days`,
        );
      return expiresAt;
    }
    // No expiry given: a link with a last day stops working when that day ends.
    const bounds = linkBounds(
      { dateFrom: input.dateFrom ?? null, dateTo: input.dateTo ?? null },
      ownerTimeZone,
    );
    return input.dateTo === undefined || bounds === null ? null : bounds.end;
  }

  async function create(ownerId: string, input: LinkCreate): Promise<CreatedLink> {
    const event = await repository.findLinkableEvent(ownerId, input.eventTypeId);
    if (event === null) throw fieldError(['eventTypeId'], 'Choose one of your active event types');
    const now = clock.now();
    const expiresAt = checkDates(input, event.ownerTimeZone, now);
    const id = randomUUID();
    const token = generateToken();
    const link = await repository.create({
      id,
      ownerId,
      eventTypeId: event.id,
      kind: 'SINGLE_USE',
      label: input.label ?? null,
      tokenHash: hashToken(token),
      encryptedToken: encryptToken(deps.cipher, token, tokenPlace(id)),
      dateFrom: input.dateFrom ?? null,
      dateTo: input.dateTo ?? null,
      windows: null,
      expiresAt,
    });
    return { ...viewOf(link, now), url: urlOf(token) };
  }

  /** The link behind a public token; the hash lookup runs for every token (no early exits). */
  async function byToken(token: string): Promise<LinkWithContext> {
    const link = await repository.findByTokenHash(hashToken(token));
    if (link === null) throw notFound();
    return link;
  }

  /**
   * An active link whose event still exists. The state is judged first: a revoked one-off (whose
   * hidden event is retired) still says "revoked", not "not found".
   */
  async function usable(token: string): Promise<LinkWithContext> {
    const link = await byToken(token);
    const state = linkStateOf(link, clock.now());
    if (state !== 'active') throw linkGone(state);
    if (!link.eventLive) throw notFound();
    return link;
  }

  /** Phase 11 M3: the hidden event and its link, then the windows ∩ free time right now. */
  async function createOneOffFrom(
    ownerId: string,
    input: OneOffCreate,
    settingsFromEventTypeId: string | null,
  ): Promise<CreatedOneOff> {
    const now = clock.now();
    const windows = normalizeWindows(input.windows, input.durationMin, now);
    if (input.location?.kind === 'google_meet' && !(await (deps.meetReady?.(ownerId) ?? false)))
      throw meetNotReady();
    let expiresAt = windows.at(-1)?.end ?? now;
    if (input.expiresAt !== undefined) {
      expiresAt = fromIsoUtc(input.expiresAt);
      if (expiresAt <= now) throw fieldError(['expiresAt'], 'The expiry must be in the future');
      if (expiresAt > now + MAX_AHEAD_MS)
        throw fieldError(
          ['expiresAt'],
          `Choose an expiry within ${String(LINK_MAX_DAYS_AHEAD)} days`,
        );
    }
    const id = randomUUID();
    const token = generateToken();
    const link = await repository.createOneOff(
      {
        title: input.title,
        durationMin: input.durationMin,
        locations: input.location === null ? [] : [input.location],
        settingsFromEventTypeId,
      },
      {
        id,
        ownerId,
        label: input.label ?? null,
        tokenHash: hashToken(token),
        encryptedToken: encryptToken(deps.cipher, token, tokenPlace(id)),
        dateFrom: null,
        dateTo: null,
        windows: windows.map(toWindow),
        expiresAt,
      },
    );
    const eventType = await eventTypeOf(link);
    const scope = scopeOf(link);
    const free = await Promise.all(
      windows.map((window) =>
        deps.availability.freeSlotsIn(eventType, scope, window, input.durationMin),
      ),
    );
    return {
      ...viewOf(link, now),
      url: urlOf(token),
      effectiveWindows: normalize(free.flat()).map(toWindow),
    };
  }

  async function eventTypeOf(link: LinkWithContext): Promise<SlotEventType> {
    const eventType = await deps.availability.eventTypeFor(link.ownerId, link.eventTypeId);
    if (eventType === null) throw notFound();
    return eventType;
  }

  /** "Create another" for a one-off: same event and settings, the windows still ahead. */
  async function duplicateOneOff(
    ownerId: string,
    source: LinkWithContext,
    now: EpochMs,
  ): Promise<CreatedOneOff> {
    const event = await repository.hiddenEventOf(ownerId, source.eventTypeId);
    const ahead = windowsOf(source).filter((window) => window.start >= now);
    if (event === null || ahead.length === 0) {
      throw new AppError(
        ErrorCode.CONFLICT,
        409,
        'Every window of this meeting has passed; create a new one-off meeting',
      );
    }
    const [location = null] = eventLocationsSchema.safeParse(event.locations).data ?? [];
    return createOneOffFrom(
      ownerId,
      {
        title: event.title,
        durationMin: event.durationMin,
        location,
        windows: ahead.map(toWindow),
        ...(source.label === null ? {} : { label: source.label }),
      },
      source.eventTypeId,
    );
  }

  return {
    create,

    /** `POST /one-off-meetings`. */
    async createOneOff(ownerId: string, input: OneOffCreate): Promise<CreatedOneOff> {
      let base: string | null = null;
      if (input.baseEventTypeId !== undefined) {
        const event = await repository.findLinkableEvent(ownerId, input.baseEventTypeId);
        if (event === null)
          throw fieldError(['baseEventTypeId'], 'Choose one of your active event types');
        base = event.id;
      }
      return createOneOffFrom(ownerId, input, base);
    },

    async list(ownerId: string, query: LinksQuery): Promise<LinksPage> {
      const now = clock.now();
      const rows = await repository.list(ownerId, {
        state: query.state,
        eventTypeId: query.eventTypeId,
        after: query.cursor === undefined ? undefined : decodeCursor(query.cursor),
        now,
        limit: PAGE_SIZE,
      });
      const page = rows.slice(0, PAGE_SIZE);
      const last = page.at(-1);
      return {
        items: page.map((link) => viewOf(link, now)),
        nextCursor: rows.length > PAGE_SIZE && last !== undefined ? encodeCursor(last) : null,
      };
    },

    /** D2: the URL again, for "copy"; only while the link can still book. */
    async url(ownerId: string, id: string): Promise<{ url: string }> {
      const link = await owned(ownerId, id);
      const state = linkStateOf(link, clock.now());
      if (state !== 'active') throw linkGone(state);
      return { url: urlOf(decryptToken(deps.cipher, link.encryptedToken, tokenPlace(link.id))) };
    },

    /** Idempotent for a revoked link; a used or expired one is no longer revocable (409). */
    async revoke(ownerId: string, id: string): Promise<SingleUseLinkView> {
      const link = await owned(ownerId, id);
      const now = clock.now();
      const state = linkStateOf(link, now);
      if (state === 'revoked') return viewOf(link, now);
      if (state !== 'active' || !(await repository.revoke(ownerId, id, now))) {
        throw new AppError(ErrorCode.CONFLICT, 409, 'Only an active link can be revoked', {
          details: { state: linkStateOf(await owned(ownerId, id), now) },
        });
      }
      // M3: a revoked one-off can never book; its hidden event goes too (unless booked).
      if (link.kind === 'ONE_OFF')
        await repository.retireHiddenEvent(ownerId, link.eventTypeId, now);
      return viewOf(await owned(ownerId, id), now);
    },

    /**
     * "Create another" (D3): a fresh link for the same event and person. Dates and expiry carry
     * over while they are still ahead; past ones are dropped rather than refused.
     */
    async duplicate(ownerId: string, id: string): Promise<CreatedLink> {
      const source = await owned(ownerId, id);
      const now = clock.now();
      if (source.kind === 'ONE_OFF') return duplicateOneOff(ownerId, source, now);
      const today = localDateOf(now, parseZone(source.ownerTimeZone));
      const keepDates = source.dateTo === null || source.dateTo >= today;
      const keepExpiry = source.expiresAt !== null && source.expiresAt > now && keepDates;
      return create(ownerId, {
        eventTypeId: source.eventTypeId,
        ...(source.label === null ? {} : { label: source.label }),
        ...(keepDates && source.dateFrom !== null ? { dateFrom: source.dateFrom } : {}),
        ...(keepDates && source.dateTo !== null ? { dateTo: source.dateTo } : {}),
        ...(keepExpiry && source.expiresAt !== null
          ? { expiresAt: toIsoUtc(source.expiresAt) }
          : {}),
      });
    },

    /** `GET /public/links/:token`: the event's booking page in link mode. */
    async page(token: string): Promise<PublicLinkPage> {
      const link = await usable(token);
      const page = await deps.publicPages.eventById(link.ownerUsername, link.eventTypeId);
      return {
        ...page,
        link: {
          label: link.label,
          dateFrom: link.dateFrom,
          dateTo: link.dateTo,
          expiresAt: isoOrNull(link.expiresAt),
        },
      };
    },

    /** `GET /public/links/:token/slots`: the event's slots in the link's scope. */
    async slots(token: string, query: SlotsQuery): Promise<SlotsResponse> {
      const link = await usable(token);
      return deps.availability.linkSlots(await eventTypeOf(link), scopeOf(link), query);
    },

    /** For the booking service: 404 when unknown; the state is the booking's to judge. */
    async resolveForBooking(token: string): Promise<ResolvedLink> {
      const link = await byToken(token);
      const state = linkStateOf(link, clock.now());
      if (state === 'active' && !link.eventLive) throw notFound();
      return {
        id: link.id,
        state,
        eventType: await eventTypeOf(link),
        username: link.ownerUsername,
        slug: link.eventSlug,
        scope: scopeOf(link),
      };
    },

    /** For reschedules of a link booking: the link's dates still apply (it stays used, D3). */
    async scopeForBooking(ownerId: string, linkId: string): Promise<LinkScope | null> {
      const link = await repository.findById(ownerId, linkId);
      return link === null ? null : scopeOf(link);
    },
  };
}

export type SingleUseLinkService = ReturnType<typeof createSingleUseLinkService>;
