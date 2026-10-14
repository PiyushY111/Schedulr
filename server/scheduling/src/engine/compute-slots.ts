import { clamp, normalize } from '../intervals';
import type { Interval } from '../intervals';
import { DAY_MS } from '../time';

import { EngineInputError } from './errors';
import { applyGlobalRules } from './stages/apply-global-rules';
import { applyLimits } from './stages/apply-limits';
import { applyNoticeAndWindow } from './stages/apply-notice-and-window';
import { applyOverrides } from './stages/apply-overrides';
import { chopIntoSlots } from './stages/chop-into-slots';
import { expandWorkingHours } from './stages/expand-working-hours';
import { subtractBusy } from './stages/subtract-busy';
import type { EngineInput, Slot } from './types';

/** The API caps requests at 45 days; this guards against runaway callers. */
export const MAX_RANGE_DAYS = 62;
export const MIN_STEP_MIN = 5;

function assertComputable({ range, settings }: EngineInput): void {
  if (range.end - range.start > MAX_RANGE_DAYS * DAY_MS) {
    throw new EngineInputError(`The range may cover at most ${String(MAX_RANGE_DAYS)} days`);
  }
  if (settings.slotStepMin < MIN_STEP_MIN) {
    throw new EngineInputError(`The slot step must be at least ${String(MIN_STEP_MIN)} minutes`);
  }
}

const hasHours = ({ weeklyRules, overrides, workingIntervalsOverride }: EngineInput) =>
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

/** Rules, overrides, busy time and settings → bookable slots, sorted by start. Pure. */
export function computeSlots(input: EngineInput): Slot[] {
  assertComputable(input);
  const { now, range, hostZone: zone, settings } = input;
  if (range.end <= range.start || settings.durationMin <= 0 || !hasHours(input)) return [];

  const free = subtractBusy(
    workingTime(input),
    input.busy,
    settings.bufferBeforeMin,
    settings.bufferAfterMin,
  );
  const bookable = applyNoticeAndWindow(
    free,
    now,
    settings.minNoticeMin,
    settings.window,
    zone,
    range,
  );
  const slots = chopIntoSlots(bookable, settings.durationMin, settings.slotStepMin, zone);
  const limited = applyLimits(slots, input.existingBookingStarts, settings, zone);
  return input.globalRules === undefined ? limited : applyGlobalRules(limited, input.globalRules);
}
