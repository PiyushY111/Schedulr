import {
  expandSeries,
  fromIsoUtc,
  icsLocalDateTime,
  MINUTE_MS,
  rruleOf,
  toIsoUtc,
} from '@scheduler/scheduling';
import type { EpochMs, IanaZone, Occurrence } from '@scheduler/scheduling';
import { ErrorCode, seriesPreviewRequestSchema } from '@scheduler/shared';
import type {
  BookingRequest,
  RecurrenceRequest,
  SeriesConflictDetails,
  SeriesPreview,
  SeriesRefusal,
} from '@scheduler/shared';
import type { TokenCipher } from '@scheduler/shared/crypto';

import type { Clock } from '../../../lib/clock';
import { AppError, fieldError, ValidationError } from '../../../lib/errors';
import { hashToken } from '../../../lib/tokens';
import { validationDetails } from '../../../middleware/validate';
import type { SlotEventType } from '../../availability/repository';
import type { AvailabilityService, CheckContext, SlotCheck } from '../../availability/service';
import { SlotTakenError } from '../booking-db-errors';
import type { BookingRepository, BookingTx, NewBooking } from '../booking.repository';
import { hostPlanOf } from '../collective/host-plan';
import { slotUnavailable } from '../errors';
import { encryptLinks, newTokens } from '../links';
import { assignRoundRobinHost, retryingRoundRobin } from '../round-robin/assign';
import { newBookingUid } from '../uid';

/** The plan's budget: 24 dates × every host's checks in one transaction (benchmarked in tests). */
export const SERIES_TX_TIMEOUT_MS = 15_000;

/** Phase 13 M5: a routed booking link links its submission for a day (as a single booking). */
const ROUTED_LINK_TTL_MS = 24 * 60 * 60_000;

type Conflicts = SeriesConflictDetails['conflicts'];

/** Thrown inside the transaction: some dates refused, so nothing is kept. */
export class SeriesConflictError extends Error {
  constructor(readonly conflicts: Conflicts) {
    super('A date of the series is not free');
    this.name = 'SeriesConflictError';
  }
}

export const seriesConflict = (conflicts: Conflicts) =>
  new AppError(
    ErrorCode.SERIES_CONFLICT,
    409,
    'Some dates of this series are not free, so nothing was booked',
    { details: { conflicts } },
  );

const noSeries = (message: string) => fieldError(['recurrence'], message);

/**
 * What the event allows (Phase 13 M5): its settings switch series on, offer the frequencies and
 * cap the count. Groups, approval events and private links are never booked as a series.
 */
export function checkRecurrence(
  eventType: SlotEventType,
  recurrence: RecurrenceRequest,
  {
    viaLink = false,
    rescheduleRequest = false,
  }: { viaLink?: boolean; rescheduleRequest?: boolean } = {},
): void {
  const { settings } = eventType;
  if (viaLink) throw noSeries('A series cannot be booked through this link');
  if (rescheduleRequest) throw noSeries('A new time for a cancelled meeting is booked on its own');
  if (!settings.recurringEnabled || settings.seatLimit !== null || settings.requiresApproval)
    throw noSeries('This event cannot be booked as a series');
  if (!settings.recurringFreqs.includes(recurrence.freq))
    throw noSeries('Choose one of the frequencies this event offers');
  if (recurrence.count > settings.recurringMaxCount)
    throw noSeries(`Book at most ${String(settings.recurringMaxCount)} meetings`);
}

const reasonOf = (outcome: Exclude<SlotCheck, 'ok'>): SeriesRefusal =>
  typeof outcome === 'object' ? 'rule' : outcome;

const conflictOf = (occurrence: Occurrence, reason: SeriesRefusal) => ({
  index: occurrence.index,
  startUtc: toIsoUtc(occurrence.start),
  reason,
});

/** `2026-10-19T10:00`: the first date's wall time in the series zone. */
function localStartOf(occurrence: Occurrence, zone: IanaZone): string {
  const local = icsLocalDateTime(occurrence.start, zone); // 20261019T100000
  return `${local.slice(0, 4)}-${local.slice(4, 6)}-${local.slice(6, 8)}T${local.slice(9, 11)}:${local.slice(11, 13)}`;
}

export interface SeriesBookingDeps {
  bookings: Pick<BookingRepository, 'withHostLock'>;
  availability: Pick<
    AvailabilityService,
    'check' | 'busyAround' | 'roundRobinCandidates' | 'seriesZone'
  >;
  clock: Clock;
  cipher: Pick<TokenCipher, 'encrypt'>;
}

export interface SeriesBookingInput {
  eventType: SlotEventType;
  request: BookingRequest;
  recurrence: RecurrenceRequest;
  /** The series' idempotency key and request hash (stored on its first date). */
  key: string;
  hash: string;
  /** The booking row for one date (everything but the date's own fields). */
  rowFor: (ids: { uid: string; key: string | null; hash: string | null }) => NewBooking;
}

/** Phase 13 M5: booking a recurring series all-or-nothing, and its preview. */
export function createSeriesBooking(deps: SeriesBookingDeps) {
  const { availability } = deps;

  async function expand(
    eventType: SlotEventType,
    start: EpochMs,
    durationMin: number,
    recurrence: RecurrenceRequest,
  ) {
    const zone = await availability.seriesZone(eventType);
    if (zone === null) throw slotUnavailable();
    return { zone, occurrences: expandSeries({ start, durationMin, zone, ...recurrence }) };
  }

  /** Google busy time across the whole series, read before the transaction. */
  const busyAcross = (eventType: SlotEventType, occurrences: readonly Occurrence[]) => {
    const first = occurrences[0]?.start ?? 0;
    const last = occurrences.at(-1)?.end ?? first;
    return availability.busyAround(eventType, first, Math.ceil((last - first) / MINUTE_MS));
  };

  /**
   * Round robin: one host free on every date (the plan: a series has one organizer). When there
   * is none, the dates the best-placed host misses are the conflicts.
   */
  async function seriesHost(
    tx: BookingTx,
    input: {
      eventType: SlotEventType;
      occurrences: readonly Occurrence[];
      durationMin: number;
      context: CheckContext;
      excluded: ReadonlySet<string>;
      now: EpochMs;
    },
  ): Promise<string> {
    const { eventType, occurrences, durationMin, context, excluded } = input;
    const free: string[][] = [];
    // One query at a time: the transaction has a single connection.
    for (const occurrence of occurrences)
      free.push(
        await availability.roundRobinCandidates(eventType, occurrence.start, durationMin, context),
      );
    const hosts = eventType.hosts.filter((host) => !excluded.has(host));
    const covered = (host: string) => free.filter((ids) => ids.includes(host)).length;
    const common = hosts.filter((host) => covered(host) === occurrences.length);
    if (common.length === 0) {
      const best = [...hosts].sort((a, b) => covered(b) - covered(a))[0];
      throw new SeriesConflictError(
        occurrences
          .filter((_, index) => best === undefined || !(free[index] ?? []).includes(best))
          .map((occurrence) =>
            conflictOf(occurrence, best === undefined ? 'unavailable' : 'taken'),
          ),
      );
    }
    return assignRoundRobinHost(tx, {
      eventTypeId: eventType.id,
      now: input.now,
      excluded,
      candidates: () => Promise.resolve(common),
    });
  }

  return {
    /** `POST /public/series/:username/:eventSlug/preview`: which dates are free right now. */
    async preview(eventType: SlotEventType, body: unknown): Promise<SeriesPreview> {
      const parsed = seriesPreviewRequestSchema.safeParse(body);
      if (!parsed.success)
        throw new ValidationError('Invalid request', {
          details: { body: validationDetails(parsed.error) },
        });
      const { startUtc, durationMin, recurrence } = parsed.data;
      if (!eventType.durations.includes(durationMin))
        throw fieldError(['durationMin'], 'Choose one of the listed durations');
      checkRecurrence(eventType, recurrence);
      const { zone, occurrences } = await expand(
        eventType,
        fromIsoUtc(startUtc),
        durationMin,
        recurrence,
      );
      const google = await busyAcross(eventType, occurrences);
      const checked = [];
      for (const occurrence of occurrences) {
        const outcome = await availability.check(eventType, occurrence.start, durationMin, {
          google,
        });
        checked.push({
          index: occurrence.index,
          startUtc: toIsoUtc(occurrence.start),
          endUtc: toIsoUtc(occurrence.end),
          shifted: occurrence.shifted,
          available: outcome === 'ok',
          reason: outcome === 'ok' ? null : reasonOf(outcome),
        });
      }
      return { zone, occurrences: checked, bookable: checked.every((date) => date.available) };
    },

    /**
     * One transaction under every host's lock: each date is checked like a single booking and
     * inserted at once, so the next date's limits count it. Any refusal rolls everything back
     * (SeriesConflictError, with every date that refused). Returns the first date's links.
     */
    async book(input: SeriesBookingInput) {
      const { eventType, request, recurrence } = input;
      const start = fromIsoUtc(request.startUtc);
      const durationMin = request.durationMin;
      const { zone, occurrences } = await expand(eventType, start, durationMin, recurrence);
      const google = await busyAcross(eventType, occurrences);
      const plan = hostPlanOf(eventType);
      const dates = occurrences.map((occurrence) => ({
        occurrence,
        uid: newBookingUid(),
        tokens: newTokens(occurrence.end),
      }));
      const [firstDate] = dates;
      if (firstDate === undefined) throw slotUnavailable();
      const first = firstDate.occurrence;
      let attempting: Occurrence = first;
      try {
        await retryingRoundRobin((excluded, assigned) =>
          deps.bookings.withHostLock(
            plan.lockIds,
            async (tx) => {
              const now = deps.clock.now();
              const context: CheckContext = { repository: tx.slots, google };
              let hostId = plan.organizerId;
              if (eventType.kind === 'ROUND_ROBIN') {
                hostId = await seriesHost(tx, {
                  eventType,
                  occurrences,
                  durationMin,
                  context,
                  excluded,
                  now,
                });
                assigned.id = hostId;
              }
              const { id: seriesId } = await tx.series.create({
                eventTypeId: eventType.id,
                organizerId: hostId,
                freq: recurrence.freq,
                count: recurrence.count,
                rrule: rruleOf(recurrence),
                timeZone: zone,
                startLocal: localStartOf(first, zone),
                icsUid: newBookingUid(),
              });
              const conflicts: Conflicts = [];
              const bookingIds: string[] = [];
              for (const { occurrence, uid, tokens } of dates) {
                attempting = occurrence;
                const outcome = await availability.check(
                  eventType,
                  occurrence.start,
                  durationMin,
                  context,
                );
                if (outcome !== 'ok') {
                  conflicts.push(conflictOf(occurrence, reasonOf(outcome)));
                  continue;
                }
                const isFirst = occurrence.index === 0;
                const { id } = await tx.insert({
                  ...input.rowFor({
                    uid,
                    key: isFirst ? input.key : null,
                    hash: isFirst ? input.hash : null,
                  }),
                  hostId,
                  start: occurrence.start,
                  end: occurrence.end,
                  tokens: tokens.rows,
                  series: { id: seriesId, index: occurrence.index },
                });
                bookingIds.push(id);
              }
              if (conflicts.length > 0) throw new SeriesConflictError(conflicts);
              const [firstId] = bookingIds;
              if (firstId === undefined) throw new SeriesConflictError(conflicts);
              if (request.routingToken !== undefined) {
                await tx.linkRoutingSubmission({
                  tokenHash: hashToken(request.routingToken),
                  bookingId: firstId,
                  eventTypeId: eventType.id,
                  ownerId: eventType.ownerId,
                  since: now - ROUTED_LINK_TTL_MS,
                });
              }
              await tx.outbox('booking.series-created', {
                bookingId: firstId,
                hostId,
                version: 1,
                seriesId,
                bookingIds,
                links: encryptLinks(deps.cipher, firstId, firstDate.tokens.raw),
              });
            },
            { timeoutMs: SERIES_TX_TIMEOUT_MS },
          ),
        );
      } catch (error) {
        if (error instanceof SeriesConflictError) throw seriesConflict(error.conflicts);
        // The constraint refused a date the check let through (a race outside the locks), or
        // round robin ran out of hosts after its retries.
        if (error instanceof SlotTakenError)
          throw seriesConflict([conflictOf(attempting, 'taken')]);
        throw error;
      }
      return { uid: firstDate.uid, links: firstDate.tokens.raw };
    },
  };
}
