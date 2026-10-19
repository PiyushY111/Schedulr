import { fromIsoUtc, MINUTE_MS, toIsoUtc } from '@scheduler/scheduling';
import type { EpochMs } from '@scheduler/scheduling';
import {
  cancelRequestSchema,
  ErrorCode,
  idempotencyKeySchema,
  rescheduleRequestSchemaFor,
} from '@scheduler/shared';
import type {
  BookingConfirmation,
  ManageView,
  PolicyRule,
  SeriesCancel,
  SeriesView,
  SlotsResponse,
} from '@scheduler/shared';

import { AppError, fieldError, NotFoundError, ValidationError } from '../../lib/errors';
import { hashToken } from '../../lib/tokens';
import { validationDetails } from '../../middleware/validate';
import type { SlotEventType } from '../availability/repository';
import type { SlotsQuery } from '../availability/schemas';
import type { AvailabilityService } from '../availability/service';

import {
  AlreadyJoinedError,
  GlobalRuleError,
  IdempotencyConflictError,
  SeatsFullError,
  SlotHeldError,
  SlotTakenError,
} from './booking-db-errors';
import { forAttendee } from './booking.repository';
import type { BookingRecord, NewBooking, StoredConfirmation } from './booking.repository';
import { encryptLinks, newTokens } from './booking.service';
import type { BookingServiceDeps } from './booking.service';
import { hostPlanOf } from './collective/host-plan';
import { confirmationOf, icsUrlOf, locationViewOf, manageUrlOf } from './confirmation';
import {
  alreadyJoined,
  keyReused,
  refusalFor,
  requestInProgress,
  ruleRefused,
  seatsFull,
  slotHeld,
  slotTaken,
} from './errors';
import { cancelSeat } from './group/leave-session.service';
import { moveSeat } from './group/move-attendee.service';
import { requestHashOf } from './idempotency';
import { cancelBlockedBy, rescheduleBlockedBy } from './policy';
import type { PolicySettings } from './policy';
import { createSeriesCancel } from './recurring/cancel-series.service';
import type { CancelFutureCommand } from './recurring/cancel-series.service';
import { seriesViewOf } from './recurring/series-view';
import type { SeriesRepository } from './recurring/series.repository';
import { newBookingUid } from './uid';

export interface ManageServiceDeps extends Pick<
  BookingServiceDeps,
  | 'bookings'
  | 'idempotency'
  | 'onAvailabilityChange'
  | 'afterCommit'
  | 'clock'
  | 'links'
  | 'cipher'
  | 'singleUseLinks'
  | 'approvalJobs'
> {
  availability: Pick<
    AvailabilityService,
    'eventTypeFor' | 'check' | 'nextSlots' | 'busyAround' | 'eventSlots'
  >;
  /** Phase 13 M5: recurring series (the manage page lists the invitee's dates). */
  series: Pick<SeriesRepository, 'find'>;
}

const POLICY_MESSAGES: Record<PolicyRule, string> = {
  not_active: 'This booking can no longer be changed',
  started: 'This meeting has already started',
  notice: 'It is too close to the meeting to change it',
  max_reschedules: 'This booking has been rescheduled as often as allowed',
};

export const policyViolation = (rule: PolicyRule) =>
  new AppError(ErrorCode.POLICY_VIOLATION, 409, POLICY_MESSAGES[rule], { details: { rule } });

const alreadyRescheduled = () =>
  new AppError(ErrorCode.CONFLICT, 409, 'This booking was already rescheduled');

const notFound = () => new NotFoundError('Not found');

/** Phase 12 M2: a request can be withdrawn until its start, whatever the cancel policy says. */
const withdrawRule = (record: BookingRecord, now: EpochMs) =>
  now >= record.start ? ('started' as const) : null;

export function viewOf(
  record: BookingRecord,
  eventType: SlotEventType,
  now: EpochMs,
  series: SeriesView | null = null,
): ManageView {
  const rescheduleRule = rescheduleBlockedBy(record, eventType.settings, now);
  const cancelRule =
    record.status === 'PENDING'
      ? withdrawRule(record, now)
      : cancelBlockedBy(record, eventType.settings, now);
  return {
    uid: record.uid,
    status: record.status,
    title: record.title,
    startUtc: toIsoUtc(record.start),
    endUtc: toIsoUtc(record.end),
    timeZone: record.inviteeTimeZone,
    durationMin: record.durationMin,
    durations: eventType.durations,
    hostName: record.hostName,
    username: record.username,
    eventSlug: record.eventSlug,
    bookAgainPath:
      record.singleUseLinkId === null ? `/${record.username}/${record.eventSlug}` : null,
    location: locationViewOf(record.location, record.hostName, record.meetingUrl),
    cancelReason: record.cancelReason,
    canReschedule: rescheduleRule === null,
    canCancel: cancelRule === null,
    rescheduleBlockedBy: rescheduleRule,
    cancelBlockedBy: cancelRule,
    series,
  };
}

/**
 * The new row of a reschedule: the same people, answers and place, on the next chain version.
 * Phase 13 M5: a date of a series' rule leaves the rule (detached): a chain of its own (own
 * calendar UID and Google event), still in the series with its original start.
 */
function rescheduledRow(
  old: BookingRecord,
  change: { start: EpochMs; durationMin: number; timeZone: string },
  ids: { uid: string; key: string; hash: string; tokens: NewBooking['tokens'] },
): NewBooking {
  const [invitee, ...others] = old.attendees;
  const detaching = old.seriesId !== null && old.occurrenceIndex !== null;
  const series =
    old.seriesId === null
      ? {}
      : {
          series: {
            id: old.seriesId,
            index: null,
            recurrenceId: old.occurrenceIndex === null ? old.recurrenceId : old.start,
          },
        };
  return {
    ...series,
    uid: ids.uid,
    eventTypeId: old.eventTypeId,
    hostId: old.hostId,
    start: change.start,
    end: change.start + change.durationMin * MINUTE_MS,
    durationMin: change.durationMin,
    inviteeTimeZone: change.timeZone,
    title: old.title,
    location: old.location,
    idempotencyKey: ids.key,
    requestHash: ids.hash,
    invitee: { name: invitee?.name ?? '', email: invitee?.email ?? '', timeZone: change.timeZone },
    guests: others.filter((a) => a.isGuest).map((a) => a.email),
    answers: old.answers.map((a) => ({
      ...a,
      value: a.value as NewBooking['answers'][number]['value'],
    })),
    tokens: ids.tokens,
    chain: detaching
      ? {
          rescheduledFromId: old.id,
          icsUid: ids.uid,
          icsSequence: 0,
          version: 1,
          rescheduleCount: old.rescheduleCount + 1,
          externalEventId: null,
          meetingUrl: null,
        }
      : {
          rescheduledFromId: old.id,
          icsUid: old.icsUid,
          icsSequence: old.icsSequence + 1,
          version: old.version + 1,
          rescheduleCount: old.rescheduleCount + 1,
          // The same Google event moves with the booking (Phase 5 writes by the chain's root id).
          externalEventId: old.externalEventId,
          meetingUrl: old.meetingUrl,
        },
  };
}

export function createManageService(deps: ManageServiceDeps) {
  const { bookings, availability, idempotency } = deps;
  const seriesCancel = createSeriesCancel(deps);

  /** Phase 13 M5: the series a booking belongs to, as the invitee sees it now. */
  async function seriesOf(record: BookingRecord): Promise<SeriesView | null> {
    if (record.seriesId === null) return null;
    const series = await deps.series.find(record.seriesId);
    return series === null ? null : seriesViewOf(series, deps.clock.now());
  }

  const manageViewOf = async (record: BookingRecord, eventType: SlotEventType) =>
    viewOf(record, eventType, deps.clock.now(), await seriesOf(record));

  /**
   * A live manage token and its event type; anything else is the same 404. Phase 12: a group
   * attendee's own link sees the session as theirs alone (`seat` is their attendee id).
   */
  async function load(token: string) {
    const found = await bookings.findByToken(hashToken(token), 'MANAGE', deps.clock.now());
    if (found === null) throw notFound();
    const eventType = await availability.eventTypeFor(found.hostId, found.eventTypeId);
    if (eventType === null) throw notFound();
    const seat = found.attendeeId;
    const record = seat === null ? found : forAttendee(found, seat);
    if (record === null) throw notFound();
    return { record, eventType, seat };
  }

  /** What the alternatives of a refused change are (the next free times of the event). */
  async function nextOf(
    eventType: SlotEventType,
    start: EpochMs,
    durationMin: number,
    link?: Awaited<ReturnType<typeof linkScopeOf>>,
  ) {
    return (await availability.nextSlots(eventType, start, durationMin, 3, link ?? undefined)).map(
      (slot) => ({ startUtc: toIsoUtc(slot.start), endUtc: toIsoUtc(slot.end) }),
    );
  }

  async function replayOrRefuse(
    key: string,
    hash: string,
    stored: StoredConfirmation,
  ): Promise<BookingConfirmation> {
    if (stored.requestHash !== hash) throw keyReused();
    return (
      (await idempotency.recall(key)) ?? confirmationOf(stored, { manageUrl: null, icsUrl: null })
    );
  }

  /** The single-use link scope a booking was made through (M2/M3), if any. */
  async function linkScopeOf(record: BookingRecord) {
    if (record.singleUseLinkId === null) return null;
    return (
      (await deps.singleUseLinks?.scopeForBooking(record.hostId, record.singleUseLinkId)) ?? null
    );
  }

  /** Phase 13 M2: every host of the booking (and whoever else is named) sees new slots. */
  async function changed(...hostIds: (string | readonly string[])[]) {
    for (const hostId of new Set(hostIds.flat())) await deps.onAvailabilityChange(hostId);
    await deps.afterCommit?.();
  }

  /**
   * Cancels a booking (invitee through the manage link, or the owner). Idempotent: cancelling a
   * cancelled booking changes nothing. The .ics and manage links stay readable.
   */
  async function cancelBooking(
    bookingId: string,
    {
      by,
      reason,
      hostId,
      policy,
    }: { by: 'owner' | 'invitee'; reason: string | null; hostId: string; policy?: PolicySettings },
  ): Promise<BookingRecord> {
    const now = deps.clock.now();
    const outcome = await bookings.withHostLock(hostId, async (tx) => {
      const current = await tx.lockBooking(bookingId);
      if (current === null) throw notFound();
      if (current.status === 'CANCELLED') return 'unchanged' as const;
      // Phase 12 M2: a PENDING request may be withdrawn (or cancelled by the owner) too.
      const pending = current.status === 'PENDING';
      if (current.status !== 'CONFIRMED' && !pending) throw policyViolation('not_active');
      if (policy !== undefined) {
        const rule = pending ? withdrawRule(current, now) : cancelBlockedBy(current, policy, now);
        if (rule !== null) throw policyViolation(rule);
      }
      await tx.cancel(current.id, { reason, by, now });
      await tx.outbox('booking.cancelled', {
        bookingId: current.id,
        hostId: current.hostId,
        version: current.version + 1,
        cancelledBy: by,
      });
      return { hostIds: current.hostIds };
    });
    if (outcome !== 'unchanged') {
      await deps.approvalJobs?.cancel({ bookingId });
      await changed(hostId, outcome.hostIds);
    }
    const after = await bookings.findById(bookingId);
    if (after === null) throw notFound();
    return after;
  }

  /**
   * Phase 12: gives one group attendee's seat back (invitee through their link, or the owner).
   * Idempotent; the last seat cancels the session. Returns the session as it is now.
   */
  async function cancelAttendee(
    hostId: string,
    attendeeId: string,
    {
      by,
      reason,
      policy,
    }: { by: 'owner' | 'invitee'; reason: string | null; policy?: PolicySettings },
  ): Promise<BookingRecord> {
    const now = deps.clock.now();
    const outcome = await bookings.withHostLock(hostId, (tx) =>
      cancelSeat(tx, {
        attendeeId,
        hostId,
        by,
        reason,
        now,
        refuse: policyViolation,
        ...(policy === undefined ? {} : { policy }),
      }),
    );
    if (outcome === 'cancelled') {
      const session = await bookings.findAttendeeBooking(attendeeId);
      if (session !== null) await deps.approvalJobs?.cancel({ bookingId: session.id, attendeeId });
      await changed(hostId);
    }
    const attendeeBooking = await bookings.findAttendeeBooking(attendeeId);
    if (attendeeBooking === null) throw notFound();
    return attendeeBooking;
  }

  /**
   * Phase 12: an attendee's reschedule moves their seat to the session at the new time (opening
   * it when needed). Idempotent through the key store: a retry after the old link was rotated
   * gets the stored answer while it lasts.
   */
  async function moveAttendee(
    loaded: { record: BookingRecord; eventType: SlotEventType; seat: string },
    body: unknown,
    key: string,
  ): Promise<BookingConfirmation> {
    const { record, eventType, seat } = loaded;
    const parsed = rescheduleRequestSchemaFor({ durations: eventType.durations }).safeParse(body);
    if (!parsed.success)
      throw new ValidationError('Invalid request', {
        details: { body: validationDetails(parsed.error) },
      });
    const remembered = await idempotency.recall(key);
    if (remembered !== null) return remembered;
    if (!(await idempotency.acquire(key))) {
      const settled = await idempotency.waitFor(() => idempotency.recall(key));
      if (settled === null) throw requestInProgress();
      return settled;
    }
    const start = fromIsoUtc(parsed.data.startUtc);
    const durationMin = record.durationMin;
    const tokens = newTokens(start + durationMin * MINUTE_MS);
    const now = deps.clock.now();
    const seatLimit = eventType.settings.seatLimit ?? record.seatLimit ?? 1;
    const google = await availability.busyAround(eventType, start, durationMin);
    let moved: Awaited<ReturnType<typeof moveSeat>>;
    try {
      moved = await bookings.withHostLock(record.hostId, async (tx) => {
        const result = await moveSeat(
          tx,
          {
            attendeeId: seat,
            eventTypeId: eventType.id,
            start,
            session: {
              uid: newBookingUid(),
              eventTypeId: eventType.id,
              hostId: record.hostId,
              start,
              end: start + durationMin * MINUTE_MS,
              durationMin,
              inviteeTimeZone: parsed.data.timeZone,
              title: record.title,
              location: record.location,
              seatLimit,
            },
            tokens: tokens.rows,
            now,
            policy: eventType.settings,
            refuse: policyViolation,
          },
          (excludeBookingId) =>
            availability.check(eventType, start, durationMin, {
              ...(excludeBookingId === undefined ? {} : { excludeBookingId }),
              repository: tx.slots,
              google,
            }),
        );
        await tx.outbox('booking.attendee-moved', {
          bookingId: result.bookingId,
          hostId: record.hostId,
          version: result.version,
          attendeeId: seat,
          previousBookingId: result.previousBookingId,
          previousVersion: result.previousVersion,
          previousSessionCancelled: result.previousSessionCancelled,
          links: encryptLinks(deps.cipher, result.bookingId, tokens.raw),
        });
        return result;
      });
    } catch (error) {
      if (error instanceof SeatsFullError)
        throw seatsFull(await nextOf(eventType, start, durationMin));
      if (error instanceof AlreadyJoinedError) throw alreadyJoined();
      if (error instanceof SlotTakenError || error instanceof SlotHeldError)
        throw (error instanceof SlotHeldError ? slotHeld : slotTaken)(
          await nextOf(eventType, start, durationMin),
        );
      if (error instanceof GlobalRuleError)
        throw ruleRefused(error.rule, await nextOf(eventType, start, durationMin));
      throw error;
    } finally {
      await idempotency.release(key);
    }

    const stored = await bookings.findConfirmationById(moved.bookingId);
    if (stored === null) throw new Error('A committed move was not found');
    const confirmation = confirmationOf(
      { ...stored, inviteeTimeZone: parsed.data.timeZone },
      {
        manageUrl: manageUrlOf(deps.links, tokens.raw.manage),
        icsUrl: icsUrlOf(deps.links, stored.uid, tokens.raw.ics),
      },
    );
    await idempotency.remember(key, confirmation);
    await changed(record.hostId);
    return confirmation;
  }

  /**
   * Phase 13 M5: every live date of a series from `from` on (the owner: from a chosen date; the
   * invitee: from now, within the cancel notice). Nothing left to cancel changes nothing.
   */
  async function cancelFuture(
    command: Omit<CancelFutureCommand, 'refuse'>,
  ): Promise<{ cancelled: number }> {
    const outcome = await seriesCancel.cancelFuture({ ...command, refuse: policyViolation });
    if (outcome.cancelledIds.length > 0) await changed(command.hostIds, outcome.hostIds);
    return { cancelled: outcome.cancelledIds.length };
  }

  return {
    cancelBooking,
    cancelAttendee,
    cancelFuture,

    async view(token: string): Promise<ManageView> {
      const { record, eventType } = await load(token);
      return manageViewOf(record, eventType);
    },

    /**
     * Phase 13 M5 `POST /public/manage/:token/series/cancel`: any manage link of a series may
     * cancel one of its dates (by uid) or every later one, under the event's cancel policy.
     */
    async cancelSeries(token: string, body: SeriesCancel): Promise<ManageView> {
      const { record, eventType } = await load(token);
      if (record.seriesId === null) throw notFound();
      const series = await deps.series.find(record.seriesId);
      if (series === null) throw notFound();
      const reason = body.reason ?? null;
      const hostIds = [...new Set(series.members.flatMap((m) => [m.hostId, ...m.hostIds]))];
      if (body.scope === 'one') {
        const date = series.members.find((member) => member.uid === body.uid);
        if (date === undefined) throw notFound();
        await cancelBooking(date.id, {
          by: 'invitee',
          reason,
          hostId: date.hostId,
          policy: eventType.settings,
        });
      } else {
        await cancelFuture({
          seriesId: series.id,
          from: deps.clock.now(),
          by: 'invitee',
          reason,
          hostIds,
          policy: eventType.settings,
        });
      }
      const after = await bookings.findById(record.id);
      if (after === null) throw notFound();
      return manageViewOf(after, eventType);
    },

    /**
     * Phase 11: the times a reschedule may pick, through the manage token (the event may be
     * hidden). A booking made through a single-use link keeps the link's dates or windows.
     */
    async slots(token: string, query: SlotsQuery): Promise<SlotsResponse> {
      const { record, eventType } = await load(token);
      const link = await linkScopeOf(record);
      return availability.eventSlots(eventType, query, link ?? undefined);
    },

    async cancel(token: string, body: unknown): Promise<ManageView> {
      const parsed = cancelRequestSchema.safeParse(body ?? {});
      if (!parsed.success)
        throw new ValidationError('Invalid request', {
          details: { body: validationDetails(parsed.error) },
        });
      const { record, eventType, seat } = await load(token);
      if (seat !== null) {
        const after = await cancelAttendee(record.hostId, seat, {
          by: 'invitee',
          reason: parsed.data.reason ?? null,
          policy: eventType.settings,
        });
        const mine = forAttendee(after, seat);
        if (mine === null) throw notFound();
        return viewOf(mine, eventType, deps.clock.now());
      }
      const after = await cancelBooking(record.id, {
        by: 'invitee',
        reason: parsed.data.reason ?? null,
        hostId: record.hostId,
        policy: eventType.settings,
      });
      return manageViewOf(after, eventType);
    },

    /**
     * One transaction: lock the booking, check the policy, supersede the old row (so the meeting
     * may move onto time it overlaps), re-check the slot, insert the new row, rotate the links.
     * A conflict rolls everything back: the original keeps its slot.
     */
    async reschedule(
      token: string,
      body: unknown,
      idempotencyKey: string | undefined,
    ): Promise<BookingConfirmation> {
      const key = idempotencyKeySchema.safeParse(idempotencyKey);
      if (!key.success)
        throw fieldError(['Idempotency-Key'], key.error.issues[0]?.message ?? 'Invalid key');
      const existing = await bookings.findByIdempotencyKey(key.data);
      let loaded: Awaited<ReturnType<typeof load>>;
      try {
        loaded = await load(token);
      } catch (error) {
        // A retry after the old link was rotated still answers with the committed result
        // (Phase 12: an attendee's move is remembered by the key store only).
        if (existing === null) {
          const remembered = await idempotency.recall(key.data);
          if (remembered !== null) return remembered;
          throw error;
        }
        return await replayOrRefuse(key.data, existing.requestHash ?? '', existing);
      }
      if (loaded.seat !== null)
        return moveAttendee({ ...loaded, seat: loaded.seat }, body, key.data);
      const { record, eventType } = loaded;
      const hash = requestHashOf({ bookingId: record.id, body });
      if (existing !== null) return replayOrRefuse(key.data, hash, existing);

      const parsed = rescheduleRequestSchemaFor({ durations: eventType.durations }).safeParse(body);
      if (!parsed.success)
        throw new ValidationError('Invalid request', {
          details: { body: validationDetails(parsed.error) },
        });
      const start = fromIsoUtc(parsed.data.startUtc);
      const durationMin = parsed.data.durationMin ?? record.durationMin;
      if (!(await idempotency.acquire(key.data))) {
        const settled = await idempotency.waitFor(() => bookings.findByIdempotencyKey(key.data));
        if (settled === null) throw requestInProgress();
        return replayOrRefuse(key.data, hash, settled);
      }

      const tokens = newTokens(start + durationMin * MINUTE_MS);
      const uid = newBookingUid();
      const now = deps.clock.now();
      const google = await availability.busyAround(eventType, start, durationMin);
      // Phase 11 M2/M3: a booking made through a single-use link keeps the link's dates (D3).
      const linkScope = await linkScopeOf(record);
      // Phase 13 M2: the same organizer (one Google event per chain); the event's hosts now.
      const plan = hostPlanOf(eventType, record.hostId);
      try {
        await bookings.withHostLock([...plan.lockIds, ...record.hostIds], async (tx) => {
          const current = await tx.lockBooking(record.id);
          if (current === null) throw notFound();
          if (current.status === 'RESCHEDULED') throw alreadyRescheduled();
          const rule = rescheduleBlockedBy(current, eventType.settings, now);
          if (rule !== null) throw policyViolation(rule);
          await tx.supersede(current.id);
          const outcome = await availability.check(eventType, start, durationMin, {
            excludeBookingId: current.id,
            ...(linkScope === null ? {} : { link: linkScope }),
            repository: tx.slots,
            google,
          });
          if (outcome !== 'ok') throw refusalFor(outcome);
          await tx.revokeTokens(current.id, ['MANAGE', 'ICS'], now);
          const row = rescheduledRow(
            current,
            { start, durationMin, timeZone: parsed.data.timeZone },
            { uid, key: key.data, hash, tokens: tokens.rows },
          );
          const { id } = await tx.insert({ ...row, coHostIds: plan.coHostIds });
          await tx.outbox('booking.rescheduled', {
            bookingId: id,
            previousBookingId: current.id,
            hostId: current.hostId,
            version: row.chain?.version ?? current.version + 1,
            links: encryptLinks(deps.cipher, id, tokens.raw),
          });
        });
      } catch (error) {
        if (
          error instanceof SlotTakenError ||
          error instanceof SlotHeldError ||
          error instanceof GlobalRuleError
        ) {
          const next = await nextOf(eventType, start, durationMin, linkScope);
          if (error instanceof GlobalRuleError) throw ruleRefused(error.rule, next);
          throw error instanceof SlotHeldError ? slotHeld(next) : slotTaken(next);
        }
        if (error instanceof IdempotencyConflictError) {
          const winner = await bookings.findByIdempotencyKey(key.data);
          if (winner !== null) return await replayOrRefuse(key.data, hash, winner);
        }
        throw error;
      } finally {
        await idempotency.release(key.data);
      }

      const stored = await bookings.findByIdempotencyKey(key.data);
      if (stored === null) throw new Error('A committed reschedule was not found by its key');
      const confirmation = confirmationOf(stored, {
        manageUrl: manageUrlOf(deps.links, tokens.raw.manage),
        icsUrl: icsUrlOf(deps.links, uid, tokens.raw.ics),
      });
      await idempotency.remember(key.data, confirmation);
      await changed(record.hostIds, plan.lockIds);
      return confirmation;
    },
  };
}

export type ManageService = ReturnType<typeof createManageService>;
