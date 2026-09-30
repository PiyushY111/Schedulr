import {
  addDays,
  computeSlots,
  DAY_MS,
  fromIsoUtc,
  MINUTE_MS,
  pad,
  engineInputSchema,
  groupByLocalDate,
  localDateOf,
  parseZone,
  startOfLocalDay,
  toIsoUtc,
} from '@scheduler/scheduling';
import type { EpochMs, Interval, Slot } from '@scheduler/scheduling';
import { normaliseUsername, usernameIssue } from '@scheduler/shared';
import type { SlotsResponse } from '@scheduler/shared';

import type { Clock } from '../../lib/clock';
import { fieldError, NotFoundError } from '../../lib/errors';

import type { BusySource } from './busy-source';
import type { SlotsCache } from './cache';
import { toEngineInput } from './engine-input';
import type { SlotEventType, SlotsRepository } from './repository';
import type { PreviewQuery, SlotsQuery } from './schemas';

export interface AvailabilityServiceDeps {
  repository: SlotsRepository;
  busy: BusySource;
  clock: Clock;
  /** Development and test: check the DB → engine mapping against `engineInputSchema`. */
  assertInput: boolean;
  /** Public slots only; the owner preview always computes. */
  cache?: SlotsCache;
  /**
   * Time held by other visitors' booking sessions (Phase 6 soft holds), subtracted after the
   * cache read: holds change every few minutes and are per viewer, so they are never cached.
   */
  heldBy?: (ownerId: string, viewerSession: string | null) => Promise<Interval[]>;
}

/** The viewer of public slots: `null` = no booking session (every hold hides its slot). */
export type HoldViewer = string | null;

export type CacheStatus = 'HIT' | 'MISS';

/** Slots overlapping held time are removed; a day left with none is dropped (like any empty day). */
export function withoutHeld(result: SlotsResponse, held: readonly Interval[]): SlotsResponse {
  if (held.length === 0) return result;
  const free = (slot: SlotsResponse['days'][number]['slots'][number]) => {
    const [start, end] = [fromIsoUtc(slot.start), fromIsoUtc(slot.end)];
    return !held.some((hold) => hold.start < end && start < hold.end);
  };
  const days = result.days
    .map((day) => ({ ...day, slots: day.slots.filter(free) }))
    .filter((day) => day.slots.length > 0);
  return { ...result, days };
}

export type SlotCheck = 'ok' | 'taken' | 'limit' | 'unavailable';

interface RunIgnore {
  limits?: boolean;
  busy?: boolean;
  bookingId?: string | undefined;
  /** Read rules and bookings through this (a transaction), not the shared pool. */
  repository?: SlotsRepository | undefined;
  /** Busy time already fetched (so a transaction makes no Google or pool calls). */
  google?: readonly Interval[] | undefined;
}

/** Inside a booking transaction: its own repository and the Google busy time read before it. */
export interface CheckContext {
  excludeBookingId?: string;
  repository?: SlotsRepository;
  google?: readonly Interval[];
}

const WEEK_MS = 7 * DAY_MS;
const ALTERNATIVES_WINDOW_MS = 14 * DAY_MS;

const withoutLimits = (eventType: SlotEventType): SlotEventType => ({
  ...eventType,
  settings: { ...eventType.settings, dailyLimit: null, weeklyLimit: null },
});

/** One message for every case, so a 404 never tells which part was wrong. */
const notFound = () => new NotFoundError('Not found');

export function createAvailabilityService(deps: AvailabilityServiceDeps) {
  const { repository } = deps;

  function durationFor(eventType: SlotEventType, requested: number | undefined): number {
    const duration = requested ?? eventType.defaultDuration;
    if (!eventType.durations.includes(duration)) {
      throw fieldError(['duration'], 'Choose one of the listed durations', 'query');
    }
    return duration;
  }

  /**
   * One engine run. Busy time = Google blocks + the host's active bookings, each padded by its
   * own event's buffers (Phase 4 D7); this event's bookings also count toward its limits.
   * `ignore` drops inputs to explain a refusal (see `check`); `ignore.bookingId` leaves out one
   * booking (a reschedule's own old row, already superseded inside its transaction).
   */
  async function run(
    eventType: SlotEventType,
    range: Interval,
    duration: number,
    ignore: RunIgnore = {},
  ): Promise<Slot[]> {
    const repo = ignore.repository ?? repository;
    const schedule = await repo.findSchedule(eventType.ownerId, eventType.settings.scheduleId);
    if (schedule === null) return [];
    // An invitee's day can span two host dates: load the host dates a day either side. Limits
    // count whole weeks, so bookings are read a week either side.
    const hostZone = parseZone(schedule.timeZone);
    const around = { start: range.start - WEEK_MS, end: range.end + WEEK_MS };
    const [overrides, google, allBookings] = await Promise.all([
      repo.findOverrides(
        schedule.id,
        addDays(localDateOf(range.start, hostZone), -1),
        addDays(localDateOf(range.end - 1, hostZone), 1),
      ),
      ignore.busy === true ? [] : (ignore.google ?? deps.busy.listBusy(eventType.ownerId, range)),
      repo.findActiveBookings(eventType.ownerId, around),
    ]);
    const bookings = allBookings.filter((b) => b.id !== ignore.bookingId);
    const booked =
      ignore.busy === true
        ? []
        : bookings.map((b) => pad(b, b.bufferBeforeMin * MINUTE_MS, b.bufferAfterMin * MINUTE_MS));
    const input = toEngineInput({
      now: deps.clock.now(),
      range,
      eventType: ignore.limits === true ? withoutLimits(eventType) : eventType,
      schedule,
      overrides,
      busy: [...google, ...booked],
      existingBookingStarts: bookings
        .filter((b) => b.eventTypeId === eventType.id)
        .map((b) => b.start),
      duration,
    });
    if (deps.assertInput) engineInputSchema.parse(input);
    return computeSlots(input);
  }

  async function compute(
    eventType: SlotEventType,
    { from, to, tz }: SlotsQuery,
    duration: number,
  ): Promise<SlotsResponse> {
    const range: Interval = {
      start: startOfLocalDay(from, tz),
      end: startOfLocalDay(addDays(to, 1), tz),
    };
    const days = groupByLocalDate(await run(eventType, range, duration), tz).map((day) => ({
      date: day.date,
      slots: day.slots.map((slot) => ({ start: toIsoUtc(slot.start), end: toIsoUtc(slot.end) })),
    }));
    return { timeZone: tz, duration, days };
  }

  /** The slots of a day either side of `start` (enough to see whether `start` is offered). */
  const around = (eventType: SlotEventType, start: EpochMs, duration: number, ignore?: RunIgnore) =>
    run(
      eventType,
      { start: start - DAY_MS, end: start + duration * MINUTE_MS + DAY_MS },
      duration,
      ignore,
    );
  const offers = (slots: readonly Slot[], start: EpochMs) =>
    slots.some((slot) => slot.start === start);

  /** Malformed or reserved usernames are 404 without a query; inactive and deleted events too. */
  async function publicEventType(username: string, slug: string): Promise<SlotEventType> {
    if (usernameIssue(username) !== undefined) throw notFound();
    const eventType = await repository.findPublicEventType(normaliseUsername(username), slug);
    if (eventType === null) throw notFound();
    return eventType;
  }

  /** The public slots as computed (read through the cache), before anyone's holds. */
  async function offered(username: string, slug: string, query: SlotsQuery) {
    const eventType = await publicEventType(username, slug);
    const duration = durationFor(eventType, query.duration);
    const ownerId = eventType.ownerId;
    const lookup = await deps.cache?.lookup({
      ownerId,
      eventTypeId: eventType.id,
      duration,
      timeZone: query.tz,
      from: query.from,
      to: query.to,
    });
    if (lookup?.value) return { result: lookup.value, cache: 'HIT' as const, ownerId };
    const result = await compute(eventType, query, duration);
    if (lookup?.key) await deps.cache?.store(lookup.key, result);
    return { result, cache: 'MISS' as const, ownerId };
  }

  return {
    publicEventType,

    /** `viewer` undefined: the offered slots as computed (holds ignored, e.g. to create one). */
    async publicSlots(
      username: string,
      slug: string,
      query: SlotsQuery,
      viewer?: HoldViewer,
    ): Promise<{ result: SlotsResponse; cache: CacheStatus }> {
      const { result, cache, ownerId } = await offered(username, slug, query);
      if (viewer === undefined || deps.heldBy === undefined) return { result, cache };
      return { result: withoutHeld(result, await deps.heldBy(ownerId, viewer)), cache };
    },

    /**
     * Whether `start` is bookable right now, and if not, why: taken by a booking or busy time,
     * a full day/week, or outside the event's rules (hours, notice, window, step). Never cached:
     * the booking transaction calls this after taking the host lock.
     */
    async check(
      eventType: SlotEventType,
      start: EpochMs,
      duration: number,
      context: CheckContext = {},
    ): Promise<SlotCheck> {
      const using = {
        bookingId: context.excludeBookingId,
        repository: context.repository,
        google: context.google,
      };
      if (offers(await around(eventType, start, duration, using), start)) return 'ok';
      if (offers(await around(eventType, start, duration, { ...using, limits: true }), start))
        return 'limit';
      if (
        offers(
          await around(eventType, start, duration, { ...using, limits: true, busy: true }),
          start,
        )
      )
        return 'taken';
      return 'unavailable';
    },

    /**
     * Google busy time around `start`, read *before* a booking transaction: inside it every read
     * goes through the transaction, so waiting transactions can never starve the pool.
     */
    busyAround: (eventType: SlotEventType, start: EpochMs, duration: number) =>
      deps.busy.listBusy(eventType.ownerId, {
        start: start - DAY_MS,
        end: start + duration * MINUTE_MS + DAY_MS,
      }),

    /** Any live event type of the owner, active or not (reschedules of existing bookings). */
    async eventTypeFor(ownerId: string, eventTypeId: string): Promise<SlotEventType | null> {
      return repository.findOwnerEventType(ownerId, eventTypeId);
    },

    /** Up to `count` free starts after `from`, within two weeks (the SLOT_TAKEN alternatives). */
    async nextSlots(
      eventType: SlotEventType,
      from: EpochMs,
      duration: number,
      count = 3,
    ): Promise<Slot[]> {
      const slots = await run(
        eventType,
        { start: from, end: from + ALTERNATIVES_WINDOW_MS },
        duration,
      );
      return slots.filter((slot) => slot.start > from).slice(0, count);
    },

    async preview(
      ownerId: string,
      { eventTypeId, ...query }: PreviewQuery,
    ): Promise<SlotsResponse> {
      const eventType = await repository.findOwnerEventType(ownerId, eventTypeId);
      if (eventType === null) throw notFound();
      return compute(eventType, query, durationFor(eventType, query.duration));
    },
  };
}

export type AvailabilityService = ReturnType<typeof createAvailabilityService>;
