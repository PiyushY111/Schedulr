import { fromIsoUtc, MINUTE_MS, toIsoUtc } from '@scheduler/scheduling';
import type { EpochMs } from '@scheduler/scheduling';
import {
  cancelRequestSchema,
  ErrorCode,
  idempotencyKeySchema,
  rescheduleRequestSchemaFor,
} from '@scheduler/shared';
import type { BookingConfirmation, ManageView, PolicyRule, SlotsResponse } from '@scheduler/shared';

import { AppError, fieldError, NotFoundError, ValidationError } from '../../lib/errors';
import { hashToken } from '../../lib/tokens';
import { validationDetails } from '../../middleware/validate';
import type { SlotEventType } from '../availability/repository';
import type { SlotsQuery } from '../availability/schemas';
import type { AvailabilityService } from '../availability/service';

import {
  GlobalRuleError,
  IdempotencyConflictError,
  SlotHeldError,
  SlotTakenError,
} from './booking-db-errors';
import type { BookingRecord, NewBooking, StoredConfirmation } from './booking.repository';
import { encryptLinks, newTokens } from './booking.service';
import type { BookingServiceDeps } from './booking.service';
import { confirmationOf, icsUrlOf, locationViewOf, manageUrlOf } from './confirmation';
import {
  keyReused,
  refusalFor,
  requestInProgress,
  ruleRefused,
  slotHeld,
  slotTaken,
} from './errors';
import { requestHashOf } from './idempotency';
import { cancelBlockedBy, rescheduleBlockedBy } from './policy';
import type { PolicySettings } from './policy';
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
> {
  availability: Pick<
    AvailabilityService,
    'eventTypeFor' | 'check' | 'nextSlots' | 'busyAround' | 'eventSlots'
  >;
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

export function viewOf(record: BookingRecord, eventType: SlotEventType, now: EpochMs): ManageView {
  const rescheduleRule = rescheduleBlockedBy(record, eventType.settings, now);
  const cancelRule = cancelBlockedBy(record, eventType.settings, now);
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
  };
}

/** The new row of a reschedule: the same people, answers and place, on the next chain version. */
function rescheduledRow(
  old: BookingRecord,
  change: { start: EpochMs; durationMin: number; timeZone: string },
  ids: { uid: string; key: string; hash: string; tokens: NewBooking['tokens'] },
): NewBooking {
  const [invitee, ...others] = old.attendees;
  return {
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
    chain: {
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

  /** A live manage token and its event type; anything else is the same 404. */
  async function load(token: string) {
    const record = await bookings.findByToken(hashToken(token), 'MANAGE', deps.clock.now());
    if (record === null) throw notFound();
    const eventType = await availability.eventTypeFor(record.hostId, record.eventTypeId);
    if (eventType === null) throw notFound();
    return { record, eventType };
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

  async function changed(hostId: string) {
    await deps.onAvailabilityChange(hostId);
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
      if (current.status !== 'CONFIRMED') throw policyViolation('not_active');
      if (policy !== undefined) {
        const rule = cancelBlockedBy(current, policy, now);
        if (rule !== null) throw policyViolation(rule);
      }
      await tx.cancel(current.id, { reason, by, now });
      await tx.outbox('booking.cancelled', {
        bookingId: current.id,
        hostId: current.hostId,
        version: current.version + 1,
        cancelledBy: by,
      });
      return 'cancelled' as const;
    });
    if (outcome === 'cancelled') await changed(hostId);
    const after = await bookings.findById(bookingId);
    if (after === null) throw notFound();
    return after;
  }

  return {
    cancelBooking,

    async view(token: string): Promise<ManageView> {
      const { record, eventType } = await load(token);
      return viewOf(record, eventType, deps.clock.now());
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
      const { record, eventType } = await load(token);
      const after = await cancelBooking(record.id, {
        by: 'invitee',
        reason: parsed.data.reason ?? null,
        hostId: record.hostId,
        policy: eventType.settings,
      });
      return viewOf(after, eventType, deps.clock.now());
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
        // A retry after the old link was rotated still answers with the committed result.
        if (existing === null) throw error;
        return await replayOrRefuse(key.data, existing.requestHash ?? '', existing);
      }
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
      try {
        await bookings.withHostLock(record.hostId, async (tx) => {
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
          const { id } = await tx.insert(
            rescheduledRow(
              current,
              { start, durationMin, timeZone: parsed.data.timeZone },
              { uid, key: key.data, hash, tokens: tokens.rows },
            ),
          );
          await tx.outbox('booking.rescheduled', {
            bookingId: id,
            previousBookingId: current.id,
            hostId: current.hostId,
            version: current.version + 1,
            links: encryptLinks(deps.cipher, id, tokens.raw),
          });
        });
      } catch (error) {
        if (
          error instanceof SlotTakenError ||
          error instanceof SlotHeldError ||
          error instanceof GlobalRuleError
        ) {
          const next = (
            await availability.nextSlots(eventType, start, durationMin, 3, linkScope ?? undefined)
          ).map((slot) => ({ startUtc: toIsoUtc(slot.start), endUtc: toIsoUtc(slot.end) }));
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
      await changed(record.hostId);
      return confirmation;
    },
  };
}

export type ManageService = ReturnType<typeof createManageService>;
