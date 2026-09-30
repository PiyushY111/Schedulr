import {
  addDays,
  computeSlots,
  engineInputSchema,
  groupByLocalDate,
  localDateOf,
  parseZone,
  startOfLocalDay,
  toIsoUtc,
} from '@scheduler/scheduling';
import type { Interval } from '@scheduler/scheduling';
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
}

export type CacheStatus = 'HIT' | 'MISS';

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

  async function compute(
    eventType: SlotEventType,
    { from, to, tz }: SlotsQuery,
    duration: number,
  ): Promise<SlotsResponse> {
    const empty: SlotsResponse = { timeZone: tz, duration, days: [] };
    const schedule = await repository.findSchedule(
      eventType.ownerId,
      eventType.settings.scheduleId,
    );
    if (schedule === null) return empty;
    const range: Interval = {
      start: startOfLocalDay(from, tz),
      end: startOfLocalDay(addDays(to, 1), tz),
    };
    // An invitee's day can span two host dates: load the host dates a day either side.
    const hostZone = parseZone(schedule.timeZone);
    const [overrides, busy] = await Promise.all([
      repository.findOverrides(
        schedule.id,
        addDays(localDateOf(range.start, hostZone), -1),
        addDays(localDateOf(range.end - 1, hostZone), 1),
      ),
      deps.busy.listBusy(eventType.ownerId, range),
    ]);
    const input = toEngineInput({
      now: deps.clock.now(),
      range,
      eventType,
      schedule,
      overrides,
      busy,
      duration,
    });
    if (deps.assertInput) engineInputSchema.parse(input);
    const days = groupByLocalDate(computeSlots(input), tz).map((day) => ({
      date: day.date,
      slots: day.slots.map((slot) => ({ start: toIsoUtc(slot.start), end: toIsoUtc(slot.end) })),
    }));
    return { ...empty, days };
  }

  /** Malformed or reserved usernames are 404 without a query; inactive and deleted events too. */
  async function publicEventType(username: string, slug: string): Promise<SlotEventType> {
    if (usernameIssue(username) !== undefined) throw notFound();
    const eventType = await repository.findPublicEventType(normaliseUsername(username), slug);
    if (eventType === null) throw notFound();
    return eventType;
  }

  return {
    publicEventType,

    async publicSlots(
      username: string,
      slug: string,
      query: SlotsQuery,
    ): Promise<{ result: SlotsResponse; cache: CacheStatus }> {
      const eventType = await publicEventType(username, slug);
      const duration = durationFor(eventType, query.duration);
      const lookup = await deps.cache?.lookup({
        ownerId: eventType.ownerId,
        eventTypeId: eventType.id,
        duration,
        timeZone: query.tz,
        from: query.from,
        to: query.to,
      });
      if (lookup?.value) return { result: lookup.value, cache: 'HIT' };
      const result = await compute(eventType, query, duration);
      if (lookup?.key) await deps.cache?.store(lookup.key, result);
      return { result, cache: 'MISS' };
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
