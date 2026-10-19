import type { ApprovalTarget } from '@scheduler/jobs';
import { fromIsoUtc, localDateOf, MINUTE_MS, parseZone, toIsoUtc } from '@scheduler/scheduling';
import type { EpochMs } from '@scheduler/scheduling';
import {
  bookingRequestSchemaFor,
  idempotencyKeySchema,
  ownerBookingMetaSchema,
  ErrorCode,
  linkStateOf,
  snippetStateOf,
} from '@scheduler/shared';
import type { BookingConfirmation, BookingRequest, PublicQuestion } from '@scheduler/shared';
import type { TokenCipher } from '@scheduler/shared/crypto';

import type { Clock } from '../../lib/clock';
import { AppError, fieldError, NotFoundError, ValidationError } from '../../lib/errors';
import { hashToken } from '../../lib/tokens';
import { validationDetails } from '../../middleware/validate';
import type { AvailabilityInvalidator } from '../availability/invalidation';
import type { SlotEventType } from '../availability/repository';
import type { AvailabilityService, SlotCheck } from '../availability/service';
import type { HoldRef } from '../holds/durable.repository';
import { snippetGone } from '../share-snippets/service';
import type { ResolvedSnippet, ShareSnippetService } from '../share-snippets/service';
import { linkGone } from '../single-use-links/service';
import type { ResolvedLink, SingleUseLinkService } from '../single-use-links/service';
import { offerExpired } from '../waitlist/waitlist.service';
import type { ResolvedOffer, WaitlistService } from '../waitlist/waitlist.service';

import { announceBooking } from './announce';
import { approvalExpiryOf, newApprovalTokens } from './approval/request';
import {
  AlreadyJoinedError,
  GlobalRuleError,
  IdempotencyConflictError,
  SeatsFullError,
  SlotHeldError,
  SlotTakenError,
} from './booking-db-errors';
import type {
  BookableEvent,
  BookingRepository,
  BookingTx,
  NewBooking,
  StoredConfirmation,
} from './booking.repository';
import type { BotGuard } from './bot-guard';
import { disabledBotGuard } from './bot-guard';
import { hostPlanOf } from './collective/host-plan';
import { confirmationOf, icsUrlOf, manageUrlOf } from './confirmation';
import type { BookingLinks } from './confirmation';
import {
  alreadyJoined,
  keyReused,
  ownerOverridable,
  refusalFor,
  requestInProgress,
  ruleRefused,
  seatsFull,
  slotHeld,
  slotTaken,
  slotUnavailable,
} from './errors';
import { groupJoinOf, joinGroupSession } from './group/join-session.service';
import type { IdempotencyStore } from './idempotency';
import { requestHashOf } from './idempotency';
import { encryptLinks, newTokens } from './links';
import { checkRecurrence, createSeriesBooking } from './recurring/book-series.service';
import { assignRoundRobinHost, retryingRoundRobin } from './round-robin/assign';
import { newBookingUid } from './uid';

export interface BookingServiceDeps {
  bookings: BookingRepository;
  availability: Pick<
    AvailabilityService,
    | 'publicEventType'
    | 'check'
    | 'nextSlots'
    | 'busyAround'
    | 'eventTypeFor'
    | 'roundRobinCandidates'
    | 'seriesZone'
  >;
  questions: { publicFor(eventTypeId: string): Promise<PublicQuestion[]> };
  /** Releases the booker's soft hold (never fails the booking). */
  releaseHold: (holdId: string, sessionId: string) => Promise<void>;
  idempotency: IdempotencyStore;
  onAvailabilityChange: AvailabilityInvalidator;
  /** Wakes the outbox relay (M5); the scheduled relay is the safety net. */
  afterCommit?: () => Promise<void>;
  clock: Clock;
  links: BookingLinks;
  /** Encrypts the one-time links into the outbox, for the confirmation email. */
  cipher: Pick<TokenCipher, 'encrypt'>;
  /** Phase 8 M2: honeypot + signed timing + Turnstile. Defaults to off. */
  botGuard?: BotGuard;
  /**
   * Phase 8 M1 per-event budget, counted only for attempts that passed the bot guard, so junk
   * POSTs cannot use up an event's bookings for real visitors. Throws when over the limit.
   */
  eventLimit?: (username: string, slug: string) => Promise<void>;
  /** Phase 11 M2: single-use links (resolved by token; their scope applies on reschedule too). */
  singleUseLinks?: Pick<SingleUseLinkService, 'resolveForBooking' | 'scopeForBooking'>;
  /** Phase 11 M6: shared-availability snippet links (resolved by their signed token). */
  shareSnippets?: Pick<ShareSnippetService, 'resolveForBooking'>;
  /** Phase 13 M6: waitlist offers (resolved by their claim token). */
  waitlist?: Pick<WaitlistService, 'resolveForBooking' | 'claimed'>;
  /**
   * Phase 12 M2: a request's expiry job (scheduled after commit; dropped when it is decided).
   * Never fails the request: the worker's sweep expires it anyway.
   */
  approvalJobs?: {
    schedule: (target: ApprovalTarget, expiresAt: EpochMs) => Promise<void>;
    cancel: (target: ApprovalTarget) => Promise<void>;
  };
}

/** Phase 9 M9: the owner books someone from the calendar. */
export interface OwnerBookingCommand {
  ownerId: string;
  /** `{ eventTypeId, override?, ...public booking body }`. */
  body: unknown;
  idempotencyKey: string | undefined;
}

export interface CreateBookingCommand {
  username: string;
  slug: string;
  body: unknown;
  idempotencyKey: string | undefined;
  holdSession: string | null;
  /** The body's `bot` member, kept out of `body` (and of the request hash). */
  bot?: unknown;
  clientIp?: string | undefined;
  /**
   * Phase 11 M1: the durable hold this booking turns into (a poll's chosen option, a snippet
   * slot). Server-side only, never from the request body. A live hold stops blocking this
   * booking and is released in the same transaction; an expired or released one is simply
   * ignored (the slot is then checked like any other).
   */
  consumeHold?: HoldRef;
}

/**
 * Phase 11 M5: a booking the server makes for the owner (a finalized poll): no form, no questions;
 * the same transaction, host lock, slot check, insert and side effects as any booking.
 */
export interface InternalBookingCommand {
  ownerId: string;
  eventTypeId: string;
  startUtc: EpochMs;
  durationMin: number;
  /** The zone the emails and manage page use for the invitee. */
  timeZone: string;
  invitee: { name: string; email: string };
  guests: { name: string; email: string }[];
  /** Unique per outcome (`poll-finalize_<pollId>`): a second insert is refused by the database. */
  idempotencyKey: string;
  /** The durable hold this booking turns into (released in the same transaction). */
  consumeHold?: HoldRef;
  pollId?: string;
  /** Under the host lock, before the slot check (e.g. lock the poll row and check its state). */
  before?: (tx: BookingTx) => Promise<void>;
  /** After the insert, in the same transaction (e.g. release other holds, finalize the poll). */
  after?: (tx: BookingTx, bookingId: string, now: EpochMs) => Promise<void>;
}

/** Phase 11 M2: `POST /public/bookings` with the link token (from the body, never the URL). */
export interface LinkBookingCommand {
  token: string;
  body: unknown;
  idempotencyKey: string | undefined;
  bot?: unknown;
  clientIp?: string | undefined;
}

/** What is being booked: an event by its public slug, or through a single-use or snippet link. */
interface BookingTarget {
  eventType: SlotEventType;
  username: string;
  slug: string;
  link: ResolvedLink | null;
  snippet?: ResolvedSnippet | null;
  /** Phase 13 M6: booked through this waitlist offer. */
  offer?: ResolvedOffer | null;
}

export { encryptLinks, linkAad, newTokens, TOKEN_GRACE_MS } from './links';

/** Phase 13 M4: a routed booking link links its submission for a day. */
const ROUTED_LINK_TTL_MS = 24 * 60 * 60_000;

export function createBookingService(deps: BookingServiceDeps) {
  const { bookings, availability, idempotency } = deps;
  const series = createSeriesBooking(deps);

  /** The alternatives shown with a 409 (computed after the transaction rolled back). */
  async function alternatives(
    eventType: SlotEventType,
    start: EpochMs,
    duration: number,
    link: ResolvedLink | null = null,
  ) {
    const next = await availability.nextSlots(eventType, start, duration, 3, link?.scope);
    return next.map((slot) => ({ startUtc: toIsoUtc(slot.start), endUtc: toIsoUtc(slot.end) }));
  }

  async function replayOrRefuse(
    key: string,
    hash: string,
    stored: StoredConfirmation,
  ): Promise<BookingConfirmation> {
    if (stored.requestHash !== hash) throw keyReused();
    // The links carry one-time tokens; after the cached copy expires only the email has them.
    return (
      (await idempotency.recall(key)) ?? confirmationOf(stored, { manageUrl: null, icsUrl: null })
    );
  }

  function parse(
    body: unknown,
    eventType: SlotEventType,
    event: BookableEvent,
    questions: PublicQuestion[],
  ) {
    const schema = bookingRequestSchemaFor({
      questions,
      allowGuests: eventType.settings.allowGuests,
      maxGuests: eventType.settings.maxGuests,
      durations: eventType.durations,
      locationCount: event.locations.length,
    });
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      throw new ValidationError('Invalid request', {
        details: { body: validationDetails(parsed.error) },
      });
    }
    const request = parsed.data;
    const location = event.locations[request.locationIndex] ?? null;
    if (location?.kind === 'phone_host_calls' && request.inviteePhone === undefined) {
      throw fieldError(['inviteePhone'], 'Add the number the host should call');
    }
    return { request, location };
  }

  function newBooking(
    request: BookingRequest,
    context: {
      eventType: SlotEventType;
      event: BookableEvent;
      questions: PublicQuestion[];
      location: BookableEvent['locations'][number] | null;
    },
    ids: { uid: string; key: string | null; hash: string | null; tokens: NewBooking['tokens'] },
  ): NewBooking {
    const start = fromIsoUtc(request.startUtc);
    const labels = new Map(context.questions.map((question) => [question.id, question.label]));
    const answers = Object.entries(request.form.answers as Record<string, unknown>).flatMap(
      ([questionId, value]) =>
        value === undefined
          ? []
          : [
              {
                questionId,
                value: value as NewBooking['answers'][number]['value'],
                labelSnapshot: labels.get(questionId) ?? '',
              },
            ],
    );
    const plan = hostPlanOf(context.eventType);
    return {
      uid: ids.uid,
      eventTypeId: context.eventType.id,
      hostId: plan.organizerId,
      coHostIds: plan.coHostIds,
      start,
      end: start + request.durationMin * MINUTE_MS,
      durationMin: request.durationMin,
      inviteeTimeZone: request.timeZone,
      title: context.event.title,
      location: { location: context.location, inviteePhone: request.inviteePhone ?? null },
      idempotencyKey: ids.key,
      requestHash: ids.hash,
      invitee: { name: request.form.name, email: request.form.email, timeZone: request.timeZone },
      guests: request.form.guests as string[],
      answers,
      tokens: ids.tokens,
    };
  }

  /**
   * A link that can no longer book is 410; a slot outside the link's dates (M2) or its one-off
   * windows (M3) is 400.
   */
  function checkLink(link: ResolvedLink, start: EpochMs, durationMin: number): void {
    if (link.state !== 'active') throw linkGone(link.state);
    const end = start + durationMin * MINUTE_MS;
    const { bounds, windows } = link.scope;
    if (bounds !== null && (start < bounds.start || end > bounds.end))
      throw fieldError(['startUtc'], 'Choose a time within the dates this link allows');
    if (windows !== null && !windows.some((window) => start >= window.start && end <= window.end))
      throw fieldError(['startUtc'], 'Choose a time within the windows this link offers');
  }

  /**
   * A snippet link books its own signed time only (400 otherwise), and only while the snippet
   * can still book (410: booked, expired, revoked).
   */
  function checkSnippet(snippet: ResolvedSnippet, start: EpochMs, durationMin: number): void {
    if (snippet.state !== 'active') throw snippetGone(snippet.state);
    if (start !== snippet.slot.start || durationMin !== snippet.slot.durationMin)
      throw fieldError(['startUtc'], 'This link is for a different time; open it again');
  }

  /**
   * Phase 13 M6: a claim books the offered time (a day entry: any time that day, in the
   * joiner's zone) at the length waited for, while the offer is live (410 otherwise).
   */
  function checkOffer(offer: ResolvedOffer, start: EpochMs, durationMin: number): void {
    const { entry } = offer;
    if (!offer.live) throw offerExpired();
    if (durationMin !== entry.durationMin)
      throw fieldError(['durationMin'], 'Book the length you waited for');
    const sameDay =
      entry.dayLocal !== null && localDateOf(start, parseZone(entry.timeZone)) === entry.dayLocal;
    if (start !== entry.offeredSlot && !sameDay)
      throw fieldError(['startUtc'], 'This offer is for a different time; open it again');
  }

  /** The snippet's consume lost (another of its links booked, or it was revoked or expired). */
  function snippetGoneAfterRace(
    row: { bookingId: string | null; revokedAt: EpochMs | null; expiresAt: EpochMs } | null,
    now: EpochMs,
  ) {
    const state = row === null ? 'revoked' : snippetStateOf(row, now);
    return snippetGone(state === 'active' ? 'booked' : state);
  }

  /** The consume lost (another booking used it, or it was revoked or expired meanwhile). */
  function goneAfterRace(
    timestamps: {
      usedAt: EpochMs | null;
      revokedAt: EpochMs | null;
      expiresAt: EpochMs | null;
    } | null,
    now: EpochMs,
  ) {
    const state = timestamps === null ? 'revoked' : linkStateOf(timestamps, now);
    return linkGone(state === 'active' ? 'used' : state);
  }

  /** Every host's cached slots change (Phase 13 M2: all of a collective booking's hosts). */
  async function invalidateAll(hostIds: readonly string[]) {
    for (const hostId of hostIds) await deps.onAvailabilityChange(hostId);
  }

  async function afterCommit(
    hostIds: readonly string[],
    request: BookingRequest,
    holdSession: string | null,
  ) {
    await invalidateAll(hostIds);
    if (request.holdId !== undefined && holdSession !== null)
      await deps.releaseHold(request.holdId, holdSession);
    await deps.afterCommit?.();
  }

  /**
   * Phase 13 M5: a series (every date or none). The key was acquired and the bot check passed;
   * the key is released here whatever happens.
   */
  async function bookSeries(
    context: {
      eventType: SlotEventType;
      event: BookableEvent;
      questions: PublicQuestion[];
      location: BookableEvent['locations'][number] | null;
      request: BookingRequest;
      recurrence: NonNullable<BookingRequest['recurrence']>;
    },
    { key, hash, holdSession }: { key: string; hash: string; holdSession: string | null },
  ): Promise<BookingConfirmation> {
    const { eventType, request } = context;
    let booked: Awaited<ReturnType<typeof series.book>>;
    try {
      booked = await series.book({
        eventType,
        request,
        recurrence: context.recurrence,
        key,
        hash,
        rowFor: (ids) => newBooking(request, context, { ...ids, tokens: [] }),
      });
    } catch (error) {
      if (error instanceof IdempotencyConflictError) {
        const winner = await bookings.findByIdempotencyKey(key);
        if (winner !== null) return await replayOrRefuse(key, hash, winner);
      }
      throw error;
    } finally {
      await idempotency.release(key);
    }
    const stored = await bookings.findByIdempotencyKey(key);
    if (stored === null) throw new Error('A committed series was not found by its key');
    const confirmation = confirmationOf(stored, {
      manageUrl: manageUrlOf(deps.links, booked.links.manage),
      icsUrl: icsUrlOf(deps.links, booked.uid, booked.links.ics),
    });
    await idempotency.remember(key, confirmation);
    await afterCommit(hostPlanOf(eventType).lockIds, request, holdSession);
    return confirmation;
  }

  /** The one booking path (Phase 6), for an event by slug or through a single-use link. */
  async function book(
    { eventType, username, slug, link, snippet = null, offer = null }: BookingTarget,
    {
      body,
      idempotencyKey,
      holdSession,
      bot,
      clientIp,
      consumeHold,
    }: Omit<CreateBookingCommand, 'username' | 'slug'>,
  ): Promise<BookingConfirmation> {
    const key = idempotencyKeySchema.safeParse(idempotencyKey);
    if (!key.success)
      throw fieldError(['Idempotency-Key'], key.error.issues[0]?.message ?? 'Invalid key');
    const [event, questions] = await Promise.all([
      bookings.findBookableEvent(eventType.ownerId, eventType.id),
      deps.questions.publicFor(eventType.id),
    ]);
    if (event === null) throw slotUnavailable();
    const { request, location } = parse(body, eventType, event, questions);
    const hash = requestHashOf({
      eventTypeId: eventType.id,
      body,
      ...(link === null ? {} : { singleUseLinkId: link.id }),
      ...(snippet === null ? {} : { shareSnippetId: snippet.id }),
      ...(offer === null ? {} : { waitlistEntryId: offer.entry.id }),
    });

    const existing = await bookings.findByIdempotencyKey(key.data);
    if (existing !== null) return replayOrRefuse(key.data, hash, existing);
    // Phase 13 M5: refused before the bot check, so a wrong choice never spends its token.
    if (request.recurrence !== undefined) {
      checkRecurrence(eventType, request.recurrence, {
        viaLink: link !== null || snippet !== null || offer !== null || consumeHold !== undefined,
        rescheduleRequest: request.rescheduleRequestToken !== undefined,
      });
    }
    // After the replay check: retrying the request that used the link gets its booking back.
    if (link !== null) checkLink(link, fromIsoUtc(request.startUtc), request.durationMin);
    if (snippet !== null) checkSnippet(snippet, fromIsoUtc(request.startUtc), request.durationMin);
    if (offer !== null) checkOffer(offer, fromIsoUtc(request.startUtc), request.durationMin);
    if (!(await idempotency.acquire(key.data))) {
      const settled = await idempotency.waitFor(() => bookings.findByIdempotencyKey(key.data));
      if (settled === null) throw requestInProgress();
      return replayOrRefuse(key.data, hash, settled);
    }
    // Only a first attempt reaches the bot guard: replays (above) never re-spend the
    // single-use Turnstile token, and a refusal frees the key for a corrected retry.
    try {
      await (deps.botGuard ?? disabledBotGuard).check({ bot, username, slug, ip: clientIp });
      await deps.eventLimit?.(username, slug);
    } catch (error) {
      await idempotency.release(key.data);
      throw error;
    }

    if (request.recurrence !== undefined) {
      return bookSeries(
        { eventType, event, questions, location, request, recurrence: request.recurrence },
        { key: key.data, hash, holdSession },
      );
    }

    const start = fromIsoUtc(request.startUtc);
    const tokens = newTokens(start + request.durationMin * MINUTE_MS);
    const uid = newBookingUid();
    const seatLimit = eventType.settings.seatLimit;
    // Phase 12 M2: on an approval event the booking is a request until the owner says yes.
    const approvalExpiresAt = approvalExpiryOf(eventType.settings, deps.clock.now());
    const approval = approvalExpiresAt === null ? null : newApprovalTokens(approvalExpiresAt);
    let requested: ApprovalTarget | null = null;
    const plan = hostPlanOf(eventType);
    const google = await availability.busyAround(eventType, start, request.durationMin);
    // A snippet link turns its own hold (when the owner held the times) into the booking.
    // Phase 13 M6: a one-on-one offer's time is held for the claimer (a group's seat is counted).
    const offerHold: HoldRef | undefined =
      offer === null || seatLimit !== null
        ? undefined
        : { source: 'WAITLIST', sourceId: offer.entry.id, optionRef: null };
    const holdRef: HoldRef | undefined =
      snippet === null
        ? (offerHold ?? consumeHold)
        : { source: 'SNIPPET', sourceId: snippet.id, optionRef: String(snippet.index) };
    try {
      // Phase 13 M3 (D5): a round-robin host who just got busy elsewhere is retried without.
      requested = await retryingRoundRobin((excluded, assigned) =>
        bookings.withHostLock(plan.lockIds, async (tx) => {
          const now = deps.clock.now();
          if (offer !== null && !(await tx.waitlist.lockLive(offer.entry.id, now)))
            throw offerExpired();
          const consumed =
            holdRef === undefined
              ? null
              : await tx.holds.findActive(eventType.ownerId, holdRef, now);
          const context = {
            repository: tx.slots,
            google,
            ...(consumed === null ? {} : { excludeHoldId: consumed.id }),
            ...(link === null ? {} : { link: link.scope }),
            ...(offer === null ? {} : { waitlistEntryId: offer.entry.id }),
          };
          const checkSlot = () =>
            availability.check(eventType, start, request.durationMin, context);
          const row = {
            ...newBooking(
              request,
              { eventType, event, questions, location },
              { uid, key: key.data, hash, tokens: [...tokens.rows, ...(approval?.rows ?? [])] },
            ),
            approvalExpiresAt,
          };
          // Phase 12: a group event adds an attendee to the slot's session (opening it if needed).
          const joined =
            seatLimit === null
              ? null
              : await joinGroupSession(
                  tx,
                  {
                    eventTypeId: eventType.id,
                    start,
                    ...groupJoinOf(row, seatLimit),
                    actor: 'invitee',
                    now,
                    waitlistEntryId: offer?.entry.id,
                  },
                  checkSlot,
                );
          let id = joined?.bookingId ?? '';
          let hostId = plan.organizerId;
          if (joined === null) {
            const outcome = await checkSlot();
            if (outcome !== 'ok') throw refusalFor(outcome);
            if (eventType.kind === 'ROUND_ROBIN') {
              hostId = await assignRoundRobinHost(tx, {
                eventTypeId: eventType.id,
                now,
                excluded,
                candidates: () =>
                  availability.roundRobinCandidates(eventType, start, request.durationMin, context),
              });
              assigned.id = hostId;
            }
            // Phase 10 M3 (D2): a used or stale link still books, just without the link back.
            const requestedFrom =
              request.rescheduleRequestToken === undefined
                ? null
                : await tx.consumeRescheduleRequest(
                    hashToken(request.rescheduleRequestToken),
                    eventType.id,
                    now,
                  );
            ({ id } = await tx.insert({
              ...row,
              hostId,
              rescheduleRequestedFromId: requestedFrom,
              singleUseLinkId: link?.id ?? null,
              shareSnippetId: snippet?.id ?? null,
            }));
            // Phase 13 M4: booked from a routed link — its submission records it (or nothing).
            if (request.routingToken !== undefined) {
              await tx.linkRoutingSubmission({
                tokenHash: hashToken(request.routingToken),
                bookingId: id,
                eventTypeId: eventType.id,
                ownerId: eventType.ownerId,
                since: now - ROUTED_LINK_TTL_MS,
              });
            }
          }
          // Inserted first: the link's booking_id must reference an existing row. Losing the
          // race here rolls the whole booking back.
          if (link !== null && !(await tx.consumeLink(link.id, id, now)))
            throw goneAfterRace(await tx.linkTimestamps(link.id), now);
          if (consumed !== null) await tx.holds.release(eventType.ownerId, consumed.id, now);
          // Phase 13 M6: the offer books once; a claim after its window (or a second one) loses.
          if (offer !== null && !(await tx.waitlist.claim(offer.entry.id, id, now)))
            throw offerExpired();
          if (snippet !== null) {
            // One booking per snippet (D9); its other times are let go at once (D8).
            if (!(await tx.consumeSnippet(snippet.id, id, now)))
              throw snippetGoneAfterRace(await tx.snippetTimestamps(snippet.id), now);
            await tx.holds.releaseBySource(eventType.ownerId, 'SNIPPET', snippet.id, now);
          }
          await announceBooking(tx, deps.cipher, {
            bookingId: id,
            hostId,
            joined,
            links: tokens.raw,
            request:
              approval === null || approvalExpiresAt === null
                ? null
                : { expiresAt: approvalExpiresAt, tokens: approval.raw },
          });
          if (approvalExpiresAt === null) return null;
          return { bookingId: id, ...(joined === null ? {} : { attendeeId: joined.attendeeId }) };
        }),
      );
    } catch (error) {
      if (error instanceof SeatsFullError)
        throw seatsFull(await alternatives(eventType, start, request.durationMin, link));
      if (error instanceof AlreadyJoinedError) throw alreadyJoined();
      if (error instanceof SlotTakenError)
        throw slotTaken(await alternatives(eventType, start, request.durationMin, link));
      if (error instanceof SlotHeldError)
        throw slotHeld(await alternatives(eventType, start, request.durationMin, link));
      if (error instanceof GlobalRuleError)
        throw ruleRefused(
          error.rule,
          await alternatives(eventType, start, request.durationMin, link),
        );
      if (error instanceof IdempotencyConflictError) {
        const winner = await bookings.findByIdempotencyKey(key.data);
        if (winner !== null) return await replayOrRefuse(key.data, hash, winner);
      }
      throw error;
    } finally {
      await idempotency.release(key.data);
    }

    const stored = await bookings.findByIdempotencyKey(key.data);
    if (stored === null) throw new Error('A committed booking was not found by its key');
    const confirmation = confirmationOf(stored, {
      manageUrl: manageUrlOf(deps.links, tokens.raw.manage),
      icsUrl: icsUrlOf(deps.links, uid, tokens.raw.ics),
    });
    await idempotency.remember(key.data, confirmation);
    await afterCommit(plan.lockIds, request, holdSession);
    if (offer !== null) await deps.waitlist?.claimed(offer.entry.id);
    if (requested !== null && approvalExpiresAt !== null)
      await deps.approvalJobs?.schedule(requested, approvalExpiresAt);
    return confirmation;
  }

  return {
    /** Phase 13 M5 `POST /public/series/:username/:eventSlug/preview`. */
    async previewSeries(username: string, slug: string, body: unknown) {
      return series.preview(await availability.publicEventType(username, slug), body);
    },

    /**
     * `POST /public/bookings/:username/:eventSlug`. Idempotent by key; the transaction holds the
     * host lock, re-checks the slot, and the exclusion constraint is the final word on overlaps.
     */
    async create(command: CreateBookingCommand): Promise<BookingConfirmation> {
      const eventType = await availability.publicEventType(command.username, command.slug);
      return book(
        { eventType, username: command.username, slug: command.slug, link: null },
        command,
      );
    },

    /**
     * Phase 11 M5: the server books for the owner (a finalized poll). Refusals are those of any
     * booking: 409 SLOT_TAKEN / SLOT_HELD / BOOKING_LIMIT_REACHED with alternatives; the hooks'
     * own errors pass through. A repeated idempotency key is 409 CONFLICT (never a second row).
     */
    async createInternal(command: InternalBookingCommand): Promise<BookingConfirmation> {
      const { ownerId, startUtc: start, durationMin } = command;
      const eventType = await availability.eventTypeFor(ownerId, command.eventTypeId);
      const event =
        eventType === null ? null : await bookings.findBookableEvent(ownerId, eventType.id);
      if (eventType === null || event === null) throw new NotFoundError('Event type not found');
      const alreadyBooked = () => new AppError(ErrorCode.CONFLICT, 409, 'This was already booked');
      if ((await bookings.findByIdempotencyKey(command.idempotencyKey)) !== null)
        throw alreadyBooked();

      const end = start + durationMin * MINUTE_MS;
      const tokens = newTokens(end);
      const uid = newBookingUid();
      const plan = hostPlanOf(eventType);
      const google = await availability.busyAround(eventType, start, durationMin);
      const guestNames = Object.fromEntries(
        command.guests.map((guest) => [guest.email, guest.name] as const),
      );
      try {
        await bookings.withHostLock(plan.lockIds, async (tx) => {
          const now = deps.clock.now();
          await command.before?.(tx);
          const consumed =
            command.consumeHold === undefined
              ? null
              : await tx.holds.findActive(ownerId, command.consumeHold, now);
          const outcome = await availability.check(eventType, start, durationMin, {
            repository: tx.slots,
            google,
            ...(consumed === null ? {} : { excludeHoldId: consumed.id }),
          });
          if (outcome !== 'ok') throw refusalFor(outcome);
          const { id } = await tx.insert({
            uid,
            eventTypeId: eventType.id,
            hostId: plan.organizerId,
            coHostIds: plan.coHostIds,
            start,
            end,
            durationMin,
            inviteeTimeZone: command.timeZone,
            title: event.title,
            location: { location: event.locations[0] ?? null, inviteePhone: null },
            idempotencyKey: command.idempotencyKey,
            requestHash: requestHashOf({ internal: command.idempotencyKey }),
            invitee: { ...command.invitee, timeZone: command.timeZone },
            guests: command.guests.map((guest) => guest.email),
            guestNames,
            answers: [],
            tokens: tokens.rows,
            pollId: command.pollId ?? null,
            actor: 'owner',
          });
          if (consumed !== null) await tx.holds.release(ownerId, consumed.id, now);
          await command.after?.(tx, id, now);
          await tx.outbox('booking.created', {
            bookingId: id,
            hostId: plan.organizerId,
            version: 1,
            links: encryptLinks(deps.cipher, id, tokens.raw),
          });
        });
      } catch (error) {
        if (error instanceof SlotTakenError)
          throw slotTaken(await alternatives(eventType, start, durationMin));
        if (error instanceof SlotHeldError)
          throw slotHeld(await alternatives(eventType, start, durationMin));
        if (error instanceof GlobalRuleError)
          throw ruleRefused(error.rule, await alternatives(eventType, start, durationMin));
        if (error instanceof IdempotencyConflictError) throw alreadyBooked();
        throw error;
      }

      const stored = await bookings.findByIdempotencyKey(command.idempotencyKey);
      if (stored === null) throw new Error('A committed booking was not found by its key');
      await invalidateAll(plan.lockIds);
      await deps.afterCommit?.();
      return confirmationOf(stored, {
        manageUrl: manageUrlOf(deps.links, tokens.raw.manage),
        icsUrl: icsUrlOf(deps.links, uid, tokens.raw.ics),
      });
    },

    /**
     * Phase 11 M2: `POST /public/bookings` through a single-use link. The same transaction as
     * any booking, plus: the slot is checked in the link's scope (its dates, focus blocks), and
     * the link is consumed atomically with the insert, so it books exactly once.
     */
    async createWithLink(command: LinkBookingCommand): Promise<BookingConfirmation> {
      if (deps.singleUseLinks === undefined) throw new NotFoundError('This link does not exist');
      const link = await deps.singleUseLinks.resolveForBooking(command.token);
      return book(
        { eventType: link.eventType, username: link.username, slug: link.slug, link },
        { ...command, holdSession: null },
      );
    },

    /**
     * Phase 11 M6: `POST /public/bookings` through a shared-availability snippet link. The same
     * transaction as any booking, for exactly the signed time; the time's hold (if any) is
     * consumed, the snippet records the booking atomically (it books once) and its other holds
     * are released.
     */
    async createWithSnippet(command: LinkBookingCommand): Promise<BookingConfirmation> {
      if (deps.shareSnippets === undefined) throw new NotFoundError('This link does not exist');
      const snippet = await deps.shareSnippets.resolveForBooking(command.token);
      return book(
        {
          eventType: snippet.eventType,
          username: snippet.username,
          slug: snippet.slug,
          link: null,
          snippet,
        },
        { ...command, holdSession: null },
      );
    },

    /**
     * Phase 13 M6: `POST /public/bookings` through a waitlist offer's claim link. The same
     * transaction as any booking, for the offered time (or, for a day, any time that day); the
     * offer's hold is consumed and the entry claimed atomically with the insert, so it books once.
     */
    async createWithWaitlist(command: LinkBookingCommand): Promise<BookingConfirmation> {
      if (deps.waitlist === undefined) throw offerExpired();
      const offer = await deps.waitlist.resolveForBooking(command.token);
      return book(
        {
          eventType: offer.eventType,
          username: offer.entry.username,
          slug: offer.entry.eventSlug,
          link: null,
          offer,
        },
        { ...command, holdSession: null },
      );
    },

    /**
     * `POST /bookings` (owner, Phase 9 M9). The same body, checks and transaction as an invitee
     * booking, on any of the owner's event types; whatever the checks refuse (a rule, hours,
     * limits, busy time) comes back overridable, and `override: true` books it anyway. Another
     * booking at the same time is still refused by the exclusion constraint.
     */
    async createForOwner({
      ownerId,
      body,
      idempotencyKey,
    }: OwnerBookingCommand): Promise<BookingConfirmation> {
      const key = idempotencyKeySchema.safeParse(idempotencyKey);
      if (!key.success)
        throw fieldError(['Idempotency-Key'], key.error.issues[0]?.message ?? 'Invalid key');
      const meta = ownerBookingMetaSchema.safeParse(body);
      if (!meta.success) {
        throw new ValidationError('Invalid request', {
          details: { body: validationDetails(meta.error) },
        });
      }
      const { eventTypeId, override = false } = meta.data;
      const { eventTypeId: _id, override: _override, ...rest } = body as Record<string, unknown>;
      const eventType = await availability.eventTypeFor(ownerId, eventTypeId);
      if (eventType === null) throw new NotFoundError('Event type not found');
      const [event, questions] = await Promise.all([
        bookings.findBookableEvent(ownerId, eventType.id),
        deps.questions.publicFor(eventType.id),
      ]);
      if (event === null) throw new NotFoundError('Event type not found');
      const { request, location } = parse(rest, eventType, event, questions);
      const hash = requestHashOf({ eventTypeId, owner: true, body: rest });

      const existing = await bookings.findByIdempotencyKey(key.data);
      if (existing !== null) return replayOrRefuse(key.data, hash, existing);
      if (!(await idempotency.acquire(key.data))) {
        const settled = await idempotency.waitFor(() => bookings.findByIdempotencyKey(key.data));
        if (settled === null) throw requestInProgress();
        return replayOrRefuse(key.data, hash, settled);
      }

      const start = fromIsoUtc(request.startUtc);
      const tokens = newTokens(start + request.durationMin * MINUTE_MS);
      const uid = newBookingUid();
      const plan = hostPlanOf(eventType);
      try {
        const google = await availability.busyAround(eventType, start, request.durationMin);
        await retryingRoundRobin((excluded, assigned) =>
          bookings.withHostLock(plan.lockIds, async (tx) => {
            const context = { repository: tx.slots, google };
            // "Book anyway" skips the checks; the database still refuses another booking's time.
            const checkSlot = async (): Promise<SlotCheck> => {
              if (override) return 'ok';
              const outcome = await availability.check(
                eventType,
                start,
                request.durationMin,
                context,
              );
              if (outcome !== 'ok') throw ownerOverridable(outcome);
              return outcome;
            };
            const row = newBooking(
              request,
              { eventType, event, questions, location },
              { uid, key: key.data, hash, tokens: tokens.rows },
            );
            const seatLimit = eventType.settings.seatLimit;
            if (seatLimit !== null) {
              // Phase 12: the owner adds someone to the group session at that time.
              const joined = await joinGroupSession(
                tx,
                {
                  eventTypeId: eventType.id,
                  start,
                  ...groupJoinOf(row, seatLimit),
                  actor: 'owner',
                  now: deps.clock.now(),
                },
                checkSlot,
              );
              const links = encryptLinks(deps.cipher, joined.bookingId, tokens.raw);
              const base = {
                bookingId: joined.bookingId,
                hostId: ownerId,
                version: joined.version,
              };
              await (joined.opened
                ? tx.outbox('booking.created', { ...base, links })
                : tx.outbox('booking.attendee-added', {
                    ...base,
                    attendeeId: joined.attendeeId,
                    links,
                  }));
              return;
            }
            await checkSlot();
            let hostId = plan.organizerId;
            if (eventType.kind === 'ROUND_ROBIN') {
              // Phase 13 M3: "Book anyway" may give it to any host (the constraint still guards).
              hostId = await assignRoundRobinHost(tx, {
                eventTypeId: eventType.id,
                now: deps.clock.now(),
                excluded,
                candidates: () =>
                  override
                    ? Promise.resolve(eventType.hosts)
                    : availability.roundRobinCandidates(
                        eventType,
                        start,
                        request.durationMin,
                        context,
                      ),
              });
              assigned.id = hostId;
            }
            const { id } = await tx.insert({ ...row, hostId });
            await tx.outbox('booking.created', {
              bookingId: id,
              hostId,
              version: 1,
              links: encryptLinks(deps.cipher, id, tokens.raw),
            });
          }),
        );
      } catch (error) {
        if (error instanceof SeatsFullError)
          throw seatsFull(await alternatives(eventType, start, request.durationMin));
        if (error instanceof AlreadyJoinedError) throw alreadyJoined();
        if (error instanceof SlotTakenError)
          throw slotTaken(await alternatives(eventType, start, request.durationMin));
        if (error instanceof IdempotencyConflictError) {
          const winner = await bookings.findByIdempotencyKey(key.data);
          if (winner !== null) return await replayOrRefuse(key.data, hash, winner);
        }
        throw error;
      } finally {
        await idempotency.release(key.data);
      }

      const stored = await bookings.findByIdempotencyKey(key.data);
      if (stored === null) throw new Error('A committed booking was not found by its key');
      const confirmation = confirmationOf(stored, {
        manageUrl: manageUrlOf(deps.links, tokens.raw.manage),
        icsUrl: icsUrlOf(deps.links, uid, tokens.raw.ics),
      });
      await idempotency.remember(key.data, confirmation);
      await afterCommit(plan.lockIds, request, null);
      return confirmation;
    },
  };
}

export type BookingService = ReturnType<typeof createBookingService>;
