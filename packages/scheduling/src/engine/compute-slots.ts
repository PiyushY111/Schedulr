import { clamp, normalize, pad } from '../intervals';
import type { Interval } from '../intervals';
import { DAY_MS, MINUTE_MS } from '../time';

import { EngineInputError } from './errors';
import { applyGlobalRules } from './stages/apply-global-rules';
import { applyLimits } from './stages/apply-limits';
import { applyNoticeAndWindow } from './stages/apply-notice-and-window';
import { applyOverrides } from './stages/apply-overrides';
import { applySeats } from './stages/apply-seats';
import { chopIntoSlots } from './stages/chop-into-slots';
import { expandWorkingHours } from './stages/expand-working-hours';
import { subtractBusy } from './stages/subtract-busy';
import type { EngineInput, GroupSession, Slot } from './types';

/** The API caps requests at 45 days; this guards against runaway callers. */
export const MAX_RANGE_DAYS = 62;
export const MIN_STEP_MIN = 5;

export function assertComputable({ range, settings }: EngineInput): void {
  if (range.end - range.start > MAX_RANGE_DAYS * DAY_MS) {
    throw new EngineInputError(`The range may cover at most ${String(MAX_RANGE_DAYS)} days`);
  }
  if (settings.slotStepMin < MIN_STEP_MIN) {
    throw new EngineInputError(`The slot step must be at least ${String(MIN_STEP_MIN)} minutes`);
  }
}

export const hasHours = ({ weeklyRules, overrides, workingIntervalsOverride }: EngineInput) =>
  workingIntervalsOverride === undefined
    ? weeklyRules.length > 0 || overrides.some((o) => !o.unavailable && o.ranges.length > 0)
    : workingIntervalsOverride.length > 0;

/** Stages 1–2: the host's working time in the range, from the schedule or the override. */
function workingTime(input: EngineInput): Interval[] {
  const { range, hostZone: zone } = input;
  if (input.workingIntervalsOverride !== undefined)
    return clamp(normalize(input.workingIntervalsOverride), range);
  const working = expandWorkingHours(input.weeklyRules, zone, range);
  return applyOverrides(working, input.overrides, zone);
}

/**
 * Stages 1–3: the host's working time minus busy time padded by the event's buffers. Phase 13:
 * collective events intersect this per host before the event-level stages run once.
 */
export function freeTime(input: EngineInput): Interval[] {
  const { settings } = input;
  return subtractBusy(
    workingTime(input),
    input.busy,
    settings.bufferBeforeMin,
    settings.bufferAfterMin,
  );
}

/** Stages 4–6 on free time: notice and window, step-aligned chopping, the event's limits. */
export function eventSlots(free: readonly Interval[], input: EngineInput): Slot[] {
  const { now, range, hostZone: zone, settings } = input;
  const bookable = applyNoticeAndWindow(
    free,
    now,
    settings.minNoticeMin,
    settings.window,
    zone,
    range,
  );
  const slots = chopIntoSlots(bookable, settings.durationMin, settings.slotStepMin, zone);
  return applyLimits(slots, input.existingBookingStarts, settings, zone);
}

/** Stages 1–7 on one input (busy time, limits and owner rules already complete). */
function pipeline(input: EngineInput): Slot[] {
  const limited = eventSlots(freeTime(input), input);
  return input.globalRules === undefined ? limited : applyGlobalRules(limited, input.globalRules);
}

/**
 * The input with the event's own sessions counted like any booking (busy, padded by this event's
 * buffers; toward its limits and the owner-wide rules), leaving out `except`.
 */
function withSessions(input: EngineInput, except?: GroupSession): EngineInput {
  const sessions = (input.seats?.sessions ?? []).filter((session) => session !== except);
  const { bufferBeforeMin, bufferAfterMin } = input.settings;
  const intervals = sessions.map(({ start, end }) => ({ start, end }));
  return {
    ...input,
    busy: [
      ...input.busy,
      ...intervals.map((i) => pad(i, bufferBeforeMin * MINUTE_MS, bufferAfterMin * MINUTE_MS)),
    ],
    existingBookingStarts: [...input.existingBookingStarts, ...intervals.map((i) => i.start)],
    globalRules:
      input.globalRules === undefined
        ? undefined
        : {
            ...input.globalRules,
            existingBookings: [...input.globalRules.existingBookings, ...intervals],
          },
  };
}

/**
 * Phase 12: a session is joinable when it has seats and joining is allowed now — i.e. it would be
 * offered if it did not exist yet (hours, notice, window and busy time still apply; it does not
 * count against limits it already uses).
 */
function offeredSessions(input: EngineInput): GroupSession[] {
  const durationMs = input.settings.durationMin * MINUTE_MS;
  return (input.seats?.sessions ?? []).filter((session) => {
    if (session.seatsLeft <= 0 || session.end - session.start !== durationMs) return false;
    const range = {
      start: Math.max(input.range.start, session.start),
      end: Math.min(input.range.end, session.end),
    };
    if (range.end - range.start !== durationMs) return false;
    return pipeline({ ...withSessions(input, session), range }).some(
      (slot) => slot.start === session.start,
    );
  });
}

/** Rules, overrides, busy time and settings → bookable slots, sorted by start. Pure. */
export function computeSlots(input: EngineInput): Slot[] {
  assertComputable(input);
  const { range, settings } = input;
  if (range.end <= range.start || settings.durationMin <= 0 || !hasHours(input)) return [];
  if (input.seats === undefined) return pipeline(input);
  return applySeats(pipeline(withSessions(input)), offeredSessions(input), input.seats.seatLimit);
}
