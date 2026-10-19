import {
  addDays,
  checkBookingRules,
  computeCollectiveSlots,
  computeRoundRobinSlots,
  computeSlots,
  fromDbInstant,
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
import type {
  EngineInput,
  EpochMs,
  IanaZone,
  RoundRobinHost,
  GlobalRulesContext,
  Interval,
  RuleViolation,
  Slot,
  VacationRange,
} from '@scheduler/scheduling';
import { isSingletonRuleType, normaliseUsername, usernameIssue } from '@scheduler/shared';
import type { GlobalRule, SlotsResponse } from '@scheduler/shared';

import type { Clock } from '../../lib/clock';
import { fieldError, NotFoundError } from '../../lib/errors';
import type { Logger } from '../../lib/logger';

import { BusyUnknownError } from './busy-source';
import type { BusySource } from './busy-source';
import type { SlotsCache } from './cache';
import { toEngineInput } from './engine-input';
import type { SlotBooking, SlotEventType, SlotRuleSettings, SlotsRepository } from './repository';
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
  /**
   * Phase 9: enforce owner-wide rules (GLOBAL_RULES_ENABLED). Vacations and the pause switch
   * apply either way. Default true.
   */
  globalRulesEnabled?: boolean;
  /** Phase 13: a collective host whose busy time is unknown hides the event's slots (logged). */
  logger?: Pick<Logger, 'warn'>;
}

/**
 * Phase 13: Google busy time per host, read before a booking transaction (see `busyAround`).
 * `null`: that host's busy time is unknown (collective events then offer nothing).
 */
export type HostBusy = Readonly<Record<string, readonly Interval[] | null>>;

/**
 * Phase 11 M2: what a single-use link changes about its event's slots. With `bounds` the link's
 * own dates replace the event's booking window (they may reach past a rolling window, up to a
 * year); without, the event's window applies. Focus blocks are bookable through links (Phase 9).
 */
export interface LinkScope {
  /** The link id: its slots are cached apart from the public page's. */
  id: string;
  /** Instants `[start, end)` the link allows; null = the event's own window. */
  bounds: Interval | null;
  /**
   * Phase 11 M3 one-off meetings: hand-picked windows used as the working hours instead of the
   * weekly schedule (busy time, notice, limits and owner rules still apply). Null: the schedule.
   */
  windows: readonly Interval[] | null;
  allowFocusBlocks: boolean;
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

/**
 * `{ rule }`: free and within the event's own rules, but an owner-wide rule refuses it.
 * `held`: free except for a durable hold (Phase 11 M1) of a poll or snippet.
 */
export type SlotCheck = 'ok' | 'taken' | 'held' | 'limit' | 'unavailable' | { rule: RuleViolation };

/** What `previewRule` reports: the default event's slots a rule would remove (next 14 days). */
export interface RulePreview {
  eventTypeId: string | null;
  removed: number;
  /** Owner-local dates that lose slots. */
  days: { date: string; removed: number }[];
}

interface RunIgnore {
  limits?: boolean;
  busy?: boolean;
  /** Leave out the owner-wide rules stage entirely (vacations and pause included). */
  rules?: boolean;
  /** Apply these rules instead of the stored active ones (the rules preview). */
  withRules?: readonly GlobalRule[] | undefined;
  bookingId?: string | undefined;
  /** Leave out durable holds (Phase 11 M1), to tell a held slot from an otherwise refused one. */
  holds?: boolean;
  /** Leave out these durable holds (the one a booking consumes; a poll's own holds). */
  holdIds?: readonly string[] | undefined;
  /** Phase 11 M2: slots as a single-use link offers them. */
  link?: LinkScope | undefined;
  /** Read rules and bookings through this (a transaction), not the shared pool. */
  repository?: SlotsRepository | undefined;
  /** Phase 13 M6: leave out every booking and group session (what a time would be if free). */
  bookings?: boolean;
  /** Phase 13 M6: the claimer's own waitlist entry (its offered seat is theirs). */
  waitlistEntryId?: string | undefined;
  /** Busy time already fetched (so a transaction makes no Google or pool calls). */
  google?: HostBusy | undefined;
}

/** Inside a booking transaction: its own repository and the Google busy time read before it. */
export interface CheckContext {
  excludeBookingId?: string;
  /** Phase 11 M1: the durable hold this booking consumes does not block it. */
  excludeHoldId?: string;
  /** Phase 11 M5: none of these holds block (a poll's own holds, when re-checking its options). */
  excludeHoldIds?: readonly string[];
  /** Phase 11 M2: the booking comes through a single-use link (its dates, focus blocks). */
  link?: LinkScope;
  /** Phase 13 M6: booked through this waitlist entry's offer (its own held seat is free). */
  waitlistEntryId?: string;
  repository?: SlotsRepository;
  google?: HostBusy;
  /**
   * The owner confirmed "Book anyway" (Phase 9 M9 owner-created bookings): owner-wide rules,
   * vacations and pause do not refuse. Never set on invitee paths.
   */
  overrideRules?: boolean;
}

const WEEK_MS = 7 * DAY_MS;
const ALTERNATIVES_WINDOW_MS = 14 * DAY_MS;
const RULE_PREVIEW_MS = 14 * DAY_MS;
/** Owner and schedule zones may differ: read vacations a little wider than the range. */
const VACATION_MARGIN_DAYS = 2;

/** A link with dates replaces the event's window (its bounds then limit the range). */
const withoutWindow = (eventType: SlotEventType): SlotEventType => ({
  ...eventType,
  settings: {
    ...eventType.settings,
    windowType: 'INDEFINITE',
    windowRollingDays: null,
    windowBusinessDays: false,
    windowStartDate: null,
    windowEndDate: null,
  },
});

const intersect = (a: Interval, b: Interval): Interval => ({
  start: Math.max(a.start, b.start),
  end: Math.min(a.end, b.end),
});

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

  /** The owner-wide rules stage's input (Phase 9 M5), or undefined when it does not apply. */
  function rulesContext(
    settings: SlotRuleSettings | null,
    input: EngineInput,
    eventType: SlotEventType,
    bookings: readonly SlotBooking[],
    ignore: RunIgnore,
  ): GlobalRulesContext | undefined {
    if (settings === null || ignore.rules === true) return undefined;
    const enabled = deps.globalRulesEnabled ?? true;
    return {
      rules: ignore.withRules ?? (enabled ? settings.rules : []),
      ownerZone: parseZone(settings.timeZone),
      weekStart: settings.weekStart === 'SUNDAY' ? 7 : 1,
      existingBookings: bookings.map(({ start, end }) => ({ start, end })),
      // Stored dates are validated on write.
      vacations: settings.vacations as VacationRange[],
      pausedAt: settings.pausedAt === null ? null : fromDbInstant(settings.pausedAt),
      bypassFocusBlocks: eventType.secret || ignore.link?.allowFocusBlocks === true,
      bufferBeforeMin: input.settings.bufferBeforeMin,
      bufferAfterMin: input.settings.bufferAfterMin,
    };
  }

  /**
   * One host's engine input. Busy time = Google blocks + every booking the host hosts (Phase 13
   * M1: through booking_hosts), each padded by its own event's buffers (Phase 4 D7); this event's
   * bookings also count toward its limits, and all of the host's bookings toward their owner-wide
   * rules (Phase 9). `ignore` drops inputs to explain a refusal (see `check`); `ignore.bookingId`
   * leaves out one booking (a reschedule's own old row, already superseded inside its
   * transaction). Durable holds (Phase 11 M1) belong to the event's owner and go to the organizer
   * input: exact ranges with no buffers of their own, active by the clock (never by a job), so the
   * event's buffers apply around them as around anything busy. Null without a schedule.
   */
  async function buildHostInput(
    eventType: SlotEventType,
    hostId: string,
    range: Interval,
    duration: number,
    ignore: RunIgnore,
    role: { organizer: boolean; collective: boolean },
  ): Promise<EngineInput | null> {
    const bounds = ignore.link?.bounds ?? null;
    const windows = ignore.link?.windows ?? null;
    // A link's own dates or windows replace the event's booking window.
    const event = bounds === null && windows === null ? eventType : withoutWindow(eventType);
    const repo = ignore.repository ?? repository;
    // The owner books on the event's schedule; a co-host always on their own default one.
    const scheduleId = hostId === eventType.ownerId ? eventType.settings.scheduleId : null;
    const schedule = await repo.findSchedule(hostId, scheduleId);
    if (schedule === null) return null;
    // An invitee's day can span two host dates: load the host dates a day either side. Limits
    // count whole weeks, so bookings are read a week either side.
    const hostZone = parseZone(schedule.timeZone);
    const around = { start: range.start - WEEK_MS, end: range.end + WEEK_MS };
    const firstDate = localDateOf(range.start, hostZone);
    const lastDate = localDateOf(range.end - 1, hostZone);
    const now = deps.clock.now();
    const prefetched = ignore.google?.[hostId];
    if (prefetched === null) throw new BusyUnknownError(hostId, 'free_busy_failed');
    const seatLimit = eventType.settings.seatLimit;
    const [overrides, google, allBookings, ruleSettings, holds, offered] = await Promise.all([
      repo.findOverrides(schedule.id, addDays(firstDate, -1), addDays(lastDate, 1)),
      ignore.busy === true
        ? []
        : (prefetched ?? deps.busy.listBusy(hostId, range, { failClosed: role.collective })),
      repo.findActiveBookings(hostId, around),
      ignore.rules === true
        ? null
        : repo.findRuleSettings(
            hostId,
            addDays(firstDate, -VACATION_MARGIN_DAYS),
            addDays(lastDate, VACATION_MARGIN_DAYS),
          ),
      ignore.busy === true || ignore.holds === true || !role.organizer
        ? []
        : repo.findActiveHolds(eventType.ownerId, around, now),
      // Phase 13 M6: a group session's seats offered to the waitlist are taken while it lasts.
      seatLimit === null || ignore.busy === true || ignore.holds === true
        ? []
        : repo.findOfferedSeats(eventType.id, range, now, ignore.waitlistEntryId),
    ]);
    const kept = allBookings.filter((b) => b.id !== ignore.bookingId && ignore.bookings !== true);
    const offeredAt = new Map(offered.map((seats) => [seats.start, seats.count]));
    // Phase 12: a GROUP event's own sessions go to the engine apart (joinable while seats last).
    const isSession = (b: SlotBooking) =>
      seatLimit !== null && b.eventTypeId === eventType.id && b.seatLimit !== null;
    const sessions = ignore.busy === true ? [] : kept.filter(isSession);
    const bookings = kept.filter((b) => !isSession(b));
    const skipped = new Set(ignore.holdIds ?? []);
    const held = holds
      .filter((hold) => !skipped.has(hold.id))
      .map(({ start, end }) => ({ start, end }));
    const booked =
      ignore.busy === true
        ? []
        : bookings.map((b) => pad(b, b.bufferBeforeMin * MINUTE_MS, b.bufferAfterMin * MINUTE_MS));
    const input = toEngineInput({
      now,
      range,
      eventType: ignore.limits === true ? withoutLimits(event) : event,
      schedule,
      overrides,
      busy: [...google, ...booked, ...held],
      existingBookingStarts: bookings
        .filter((b) => b.eventTypeId === eventType.id)
        .map((b) => b.start),
      duration,
    });
    const globalRules = rulesContext(ruleSettings, input, eventType, bookings, ignore);
    const withWindows = windows === null ? input : { ...input, workingIntervalsOverride: windows };
    const withRules = globalRules === undefined ? withWindows : { ...withWindows, globalRules };
    const full =
      seatLimit === null
        ? withRules
        : {
            ...withRules,
            seats: {
              seatLimit,
              sessions: sessions.map((b) => ({
                start: b.start,
                end: b.end,
                seatsLeft: Math.max(
                  0,
                  (b.seatLimit ?? 0) - b.seatsTaken - (offeredAt.get(b.start) ?? 0),
                ),
              })),
            },
          };
    if (deps.assertInput) engineInputSchema.parse(full);
    return full;
  }

  /** Every host's input with their id, the organizer first, and the event's kind. */
  interface HostInputs {
    kind: SlotEventType['kind'];
    hosts: RoundRobinHost[];
  }

  /**
   * Every host's input, the organizer first (Phase 13: one for a one-host event). Null when
   * nothing can be offered: no hosts, a host without a schedule, or (collective) a host whose busy
   * time is unknown (fail closed: never offer a time someone may not have). Round robin drops
   * just that host (logged): the others can still take the booking.
   */
  async function buildInputs(
    eventType: SlotEventType,
    requested: Interval,
    duration: number,
    ignore: RunIgnore = {},
  ): Promise<HostInputs | null> {
    const bounds = ignore.link?.bounds ?? null;
    const range = bounds === null ? requested : intersect(requested, bounds);
    if (range.end <= range.start || eventType.hosts.length === 0) return null;
    const collective = eventType.kind === 'COLLECTIVE';
    const roundRobin = eventType.kind === 'ROUND_ROBIN';
    const unknown = (error: BusyUnknownError) => {
      deps.logger?.warn(
        { eventTypeId: eventType.id, hostId: error.userId, reason: error.reason },
        roundRobin
          ? 'A round-robin host has unknown busy time; leaving them out'
          : 'A collective host has unknown busy time; hiding the event slots',
      );
    };
    const one = async (hostId: string, index: number) => {
      try {
        const input = await buildHostInput(eventType, hostId, range, duration, ignore, {
          organizer: index === 0,
          collective: collective || roundRobin,
        });
        return input === null ? null : { hostId, input };
      } catch (error) {
        if (!(error instanceof BusyUnknownError)) throw error;
        unknown(error);
        if (roundRobin) return null;
        throw error;
      }
    };
    try {
      const built = await Promise.all(eventType.hosts.map(one));
      const hosts = built.filter((host) => host !== null);
      if (hosts.length === 0 || (!roundRobin && hosts.length !== built.length)) return null;
      return { kind: eventType.kind, hosts };
    } catch (error) {
      if (error instanceof BusyUnknownError) return null;
      throw error;
    }
  }

  /**
   * One host: the Phase 4 engine; several: the intersection (collective, M2) or the union with
   * who can take each slot (round robin, M3).
   */
  const slotsOf = ({ kind, hosts }: HostInputs): Slot[] => {
    const [only] = hosts;
    if (hosts.length === 1 && only !== undefined) return computeSlots(only.input);
    if (kind === 'ROUND_ROBIN') {
      return computeRoundRobinSlots({ hosts }).map(({ hostIds: _hostIds, ...slot }) => slot);
    }
    return computeCollectiveSlots({ hosts: hosts.map((host) => host.input) });
  };

  const withoutRules = (built: HostInputs): HostInputs => ({
    ...built,
    hosts: built.hosts.map((host) => ({
      ...host,
      input: { ...host.input, globalRules: undefined },
    })),
  });

  /** The first owner-wide rule of any host that refuses `candidate`. */
  function ruleRefusing(built: HostInputs, candidate: Interval): RuleViolation | null {
    for (const { input } of built.hosts) {
      if (input.globalRules === undefined) continue;
      const rule = checkBookingRules(candidate, input.globalRules);
      if (rule !== null) return rule;
    }
    return null;
  }

  /** A booking transaction's check context, as `buildInputs` takes it. */
  const usingOf = (context: CheckContext): RunIgnore => ({
    bookingId: context.excludeBookingId,
    holdIds: [
      ...(context.excludeHoldId === undefined ? [] : [context.excludeHoldId]),
      ...(context.excludeHoldIds ?? []),
    ],
    link: context.link,
    repository: context.repository,
    google: context.google,
    rules: context.overrideRules === true,
    waitlistEntryId: context.waitlistEntryId,
  });

  async function run(
    eventType: SlotEventType,
    range: Interval,
    duration: number,
    ignore: RunIgnore = {},
  ): Promise<Slot[]> {
    const inputs = await buildInputs(eventType, range, duration, ignore);
    return inputs === null ? [] : slotsOf(inputs);
  }

  const toDays = (slots: readonly Slot[], tz: SlotsQuery['tz']) =>
    groupByLocalDate(slots, tz).map((day) => ({
      date: day.date,
      slots: day.slots.map((slot) => ({
        start: toIsoUtc(slot.start),
        end: toIsoUtc(slot.end),
        ...(slot.seatsLeft === undefined ? {} : { seatsLeft: slot.seatsLeft }),
      })),
    }));

  const queryRange = ({ from, to, tz }: SlotsQuery): Interval => ({
    start: startOfLocalDay(from, tz),
    end: startOfLocalDay(addDays(to, 1), tz),
  });

  /**
   * Phase 13 M6: the times a waitlist can wait for — offered once bookings, sessions, holds and
   * limits are left out, but not offered now (taken, full, held for an offer, a full day).
   */
  async function fullOf(
    eventType: SlotEventType,
    range: Interval,
    duration: number,
    offered: readonly Slot[],
    tz: SlotsQuery['tz'],
  ) {
    const free = new Set(offered.map((slot) => slot.start));
    const unbooked = await run(eventType, range, duration, {
      bookings: true,
      holds: true,
      limits: true,
    });
    return groupByLocalDate(
      unbooked.filter((slot) => !free.has(slot.start)),
      tz,
    ).map((day) => ({
      date: day.date,
      slots: day.slots.map((slot) => ({ start: toIsoUtc(slot.start), end: toIsoUtc(slot.end) })),
    }));
  }

  async function compute(
    eventType: SlotEventType,
    query: SlotsQuery,
    duration: number,
    link?: LinkScope,
  ): Promise<SlotsResponse> {
    const range = queryRange(query);
    const slots = await run(eventType, range, duration, { link });
    const days = toDays(slots, query.tz);
    const waitlist =
      link === undefined &&
      eventType.settings.waitlistEnabled &&
      (eventType.kind === 'ONE_ON_ONE' || eventType.kind === 'GROUP');
    if (!waitlist) return { timeZone: query.tz, duration, days };
    const full = await fullOf(eventType, range, duration, slots, query.tz);
    return { timeZone: query.tz, duration, days, full };
  }

  /**
   * The owner preview: the same slots, plus why each day the owner-wide stage emptied has
   * nothing (the reason of its first refused slot; a paused owner gets PAUSED everywhere).
   */
  async function explain(
    eventType: SlotEventType,
    query: SlotsQuery,
    duration: number,
  ): Promise<SlotsResponse> {
    const inputs = await buildInputs(eventType, queryRange(query), duration);
    if (inputs === null) return { timeZone: query.tz, duration, days: [], unavailable: [] };
    const days = toDays(slotsOf(inputs), query.tz);
    if (inputs.hosts.every(({ input }) => input.globalRules === undefined))
      return { timeZone: query.tz, duration, days, unavailable: [] };
    const offered = new Set(days.map((day) => day.date));
    const unruled = groupByLocalDate(slotsOf(withoutRules(inputs)), query.tz);
    const unavailable = unruled.flatMap((day) => {
      const [first] = day.slots;
      if (offered.has(day.date) || first === undefined) return [];
      const reason = ruleRefusing(inputs, first);
      return reason === null ? [] : [{ date: day.date, reason }];
    });
    return { timeZone: query.tz, duration, days, unavailable };
  }

  /** A day either side of `start`: enough to see whether `start` is offered. */
  const aroundRange = (start: EpochMs, duration: number): Interval => ({
    start: start - DAY_MS,
    end: start + duration * MINUTE_MS + DAY_MS,
  });
  const around = (eventType: SlotEventType, start: EpochMs, duration: number, ignore?: RunIgnore) =>
    run(eventType, aroundRange(start, duration), duration, ignore);
  const offers = (slots: readonly Slot[], start: EpochMs) =>
    slots.some((slot) => slot.start === start);

  /** Malformed or reserved usernames are 404 without a query; inactive and deleted events too. */
  async function publicEventType(username: string, slug: string): Promise<SlotEventType> {
    if (usernameIssue(username) !== undefined) throw notFound();
    const eventType = await repository.findPublicEventType(normaliseUsername(username), slug);
    if (eventType === null) throw notFound();
    return eventType;
  }

  /** Slots read through the cache; a link's under its own variant key. */
  async function cached(eventType: SlotEventType, query: SlotsQuery, link?: LinkScope) {
    const duration = durationFor(eventType, query.duration);
    const ownerId = eventType.ownerId;
    const lookup = await deps.cache?.lookup(
      {
        ownerId,
        eventTypeId: eventType.id,
        duration,
        timeZone: query.tz,
        from: query.from,
        to: query.to,
        variant: link === undefined ? undefined : `link:${link.id}`,
      },
      eventType.kind === 'COLLECTIVE' || eventType.kind === 'ROUND_ROBIN'
        ? eventType.hosts
        : undefined,
    );
    if (lookup?.value) return { result: lookup.value, cache: 'HIT' as const, ownerId };
    const result = await compute(eventType, query, duration, link);
    if (lookup?.key) await deps.cache?.store(lookup.key, result);
    return { result, cache: 'MISS' as const, ownerId };
  }

  /** The public slots as computed (read through the cache), before anyone's holds. */
  async function offered(username: string, slug: string, query: SlotsQuery) {
    return cached(await publicEventType(username, slug), query);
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
     * Phase 11 M4: free starts for an event that is not stored yet (a poll being drafted), uncached:
     * the caller builds the event's settings.
     */
    freeSlotsFor: (eventType: SlotEventType, query: SlotsQuery): Promise<SlotsResponse> =>
      compute(eventType, query, eventType.defaultDuration),

    /**
     * Phase 11: any event's slots by its record (hidden ones too), through the link's scope when
     * given; read through the cache. The manage page's reschedule picker uses this.
     */
    async eventSlots(
      eventType: SlotEventType,
      query: SlotsQuery,
      link?: LinkScope,
    ): Promise<SlotsResponse> {
      return (await cached(eventType, query, link)).result;
    },

    /**
     * Phase 11 M2: an event's slots as its single-use link offers them (cached per link). No
     * soft holds: a single-use link has one visitor.
     */
    async linkSlots(
      eventType: SlotEventType,
      link: LinkScope,
      query: SlotsQuery,
    ): Promise<SlotsResponse> {
      return (await cached(eventType, query, link)).result;
    },

    /**
     * Phase 11 M3: the free starts inside `range` as the link offers them (uncached), e.g. a
     * one-off window ∩ real availability when the owner creates it.
     */
    freeSlotsIn: (
      eventType: SlotEventType,
      link: LinkScope,
      range: Interval,
      duration: number,
    ): Promise<Slot[]> => run(eventType, range, duration, { link }),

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
      const using = usingOf(context);
      const inputs = await buildInputs(eventType, aroundRange(start, duration), duration, using);
      if (inputs === null) return 'unavailable';
      if (offers(slotsOf(inputs), start)) return 'ok';
      // Offered without the owner-wide stage: a rule (or vacation / pause) of some host refuses it.
      if (inputs.hosts.some(({ input }) => input.globalRules !== undefined)) {
        if (offers(slotsOf(withoutRules(inputs)), start)) {
          const rule = ruleRefusing(inputs, { start, end: start + duration * MINUTE_MS });
          if (rule !== null) return { rule };
        }
      }
      // Offered once durable holds are left out: a hold of a poll or snippet is what refuses it.
      if (offers(await around(eventType, start, duration, { ...using, holds: true }), start))
        return 'held';
      const plain = { ...using, rules: true };
      if (offers(await around(eventType, start, duration, { ...plain, limits: true }), start))
        return 'limit';
      if (
        offers(
          await around(eventType, start, duration, { ...plain, limits: true, busy: true }),
          start,
        )
      )
        return 'taken';
      return 'unavailable';
    },

    /**
     * Phase 13 M3: who of a round-robin event's hosts can take `start` right now (free, within
     * their own rules and the event's), read like `check` (inside the booking transaction).
     * Empty for other kinds, or when nobody can.
     */
    async roundRobinCandidates(
      eventType: SlotEventType,
      start: EpochMs,
      duration: number,
      context: CheckContext = {},
    ): Promise<string[]> {
      if (eventType.kind !== 'ROUND_ROBIN') return [];
      const built = await buildInputs(
        eventType,
        aroundRange(start, duration),
        duration,
        usingOf(context),
      );
      if (built === null) return [];
      const slot = computeRoundRobinSlots(built).find((candidate) => candidate.start === start);
      return slot?.hostIds ?? [];
    },

    /**
     * Google busy time around `start`, read *before* a booking transaction: inside it every read
     * goes through the transaction, so waiting transactions can never starve the pool.
     */
    async busyAround(
      eventType: SlotEventType,
      start: EpochMs,
      duration: number,
    ): Promise<HostBusy> {
      const range = { start: start - DAY_MS, end: start + duration * MINUTE_MS + DAY_MS };
      // Multi-host: an unknown host is null (collective hides the slot; round robin skips them).
      const failClosed = eventType.kind === 'COLLECTIVE' || eventType.kind === 'ROUND_ROBIN';
      const entries = await Promise.all(
        eventType.hosts.map(async (hostId) => {
          try {
            return [hostId, await deps.busy.listBusy(hostId, range, { failClosed })] as const;
          } catch (error) {
            if (error instanceof BusyUnknownError) return [hostId, null] as const;
            throw error;
          }
        }),
      );
      return Object.fromEntries(entries);
    },

    /**
     * Phase 13 M5: the zone a series keeps its wall time in — the event's fixed zone, else the
     * schedule the owner offers it on. Null without a schedule (nothing can be booked).
     */
    async seriesZone(eventType: SlotEventType): Promise<IanaZone | null> {
      const { timeZoneMode, fixedTimeZone, scheduleId } = eventType.settings;
      if (timeZoneMode === 'FIXED' && fixedTimeZone !== null) return parseZone(fixedTimeZone);
      const schedule = await repository.findSchedule(eventType.ownerId, scheduleId);
      return schedule === null ? null : parseZone(schedule.timeZone);
    },

    /** Any live event type of the owner, active or not (reschedules of existing bookings). */
    async eventTypeFor(ownerId: string, eventTypeId: string): Promise<SlotEventType | null> {
      return repository.findOwnerEventType(ownerId, eventTypeId);
    },

    /**
     * Up to `count` free starts after `from`, within two weeks (the SLOT_TAKEN alternatives);
     * inside the link's scope for a single-use link booking.
     */
    async nextSlots(
      eventType: SlotEventType,
      from: EpochMs,
      duration: number,
      count = 3,
      link?: LinkScope,
    ): Promise<Slot[]> {
      const slots = await run(
        eventType,
        { start: from, end: from + ALTERNATIVES_WINDOW_MS },
        duration,
        { link },
      );
      return slots.filter((slot) => slot.start > from).slice(0, count);
    },

    /**
     * What saving `rule` would change (Phase 9 M4 preview): the owner's first active event's slots
     * over the next 14 days, with the stored active rules vs. with `rule` added (replacing a
     * stored rule of the same singleton type). Applies whether or not enforcement is enabled.
     */
    async previewRule(ownerId: string, rule: GlobalRule): Promise<RulePreview> {
      const eventType = await repository.findDefaultEventType(ownerId);
      if (eventType === null) return { eventTypeId: null, removed: 0, days: [] };
      const now = deps.clock.now();
      const range = { start: now, end: now + RULE_PREVIEW_MS };
      // Only the zone and the stored rules are used here; the vacation dates do not matter.
      const today = localDateOf(now, parseZone('UTC'));
      const settings = await repository.findRuleSettings(ownerId, today, today);
      const zone = parseZone(settings?.timeZone ?? 'UTC');
      const stored = settings?.rules ?? [];
      const others = isSingletonRuleType(rule.type)
        ? stored.filter((existing) => existing.type !== rule.type)
        : stored;
      const duration = eventType.defaultDuration;
      const [before, after] = await Promise.all([
        run(eventType, range, duration, { withRules: stored }),
        run(eventType, range, duration, { withRules: [...others, rule] }),
      ]);
      const kept = new Set(after.map((slot) => slot.start));
      const removed = before.filter((slot) => !kept.has(slot.start));
      const perDay = new Map<string, number>();
      for (const slot of removed) {
        const date = localDateOf(slot.start, zone);
        perDay.set(date, (perDay.get(date) ?? 0) + 1);
      }
      return {
        eventTypeId: eventType.id,
        removed: removed.length,
        days: [...perDay].map(([date, count]) => ({ date, removed: count })),
      };
    },

    async preview(
      ownerId: string,
      { eventTypeId, ...query }: PreviewQuery,
    ): Promise<SlotsResponse> {
      const eventType = await repository.findOwnerEventType(ownerId, eventTypeId);
      if (eventType === null) throw notFound();
      return explain(eventType, query, durationFor(eventType, query.duration));
    },
  };
}

export type AvailabilityService = ReturnType<typeof createAvailabilityService>;
