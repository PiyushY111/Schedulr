import { contains, normalize } from '../../intervals';
import type { Interval } from '../../intervals';
import { assertComputable, eventSlots, freeTime, hasHours } from '../compute-slots';
import { EngineInputError } from '../errors';
import { applyGlobalRules } from '../stages/apply-global-rules';
import type { EngineInput, Slot } from '../types';

/** Phase 13 M3: one host of a round-robin event (their own schedule, busy time and rules). */
export interface RoundRobinHost {
  hostId: string;
  input: EngineInput;
}

export interface RoundRobinInput {
  /**
   * The first host's zone sets the event's day boundaries (notice, window, step, event limits).
   * Every host's `existingBookingStarts` (their bookings of this event) together count toward the
   * event's daily/weekly limits: each round-robin booking has exactly one host.
   */
  hosts: readonly RoundRobinHost[];
}

/** A slot and who could take it (never exposed publicly; the booking picks among them). */
export interface RoundRobinSlot extends Slot {
  hostIds: string[];
}

/** Sorted, non-overlapping `free` covers `slot` (two pointers would do; lists are short). */
const covers = (free: readonly Interval[], slot: Interval) =>
  free.some((window) => contains(window, slot));

/**
 * The slots at least one host can take: every host's free time (stages 1–3, in their own zone)
 * unioned; the event's stages once on the union; then per slot the hosts whose free time covers
 * it and whose owner-wide rules (caps, vacation, pause) allow it. Slots nobody can take go.
 */
export function computeRoundRobinSlots({ hosts }: RoundRobinInput): RoundRobinSlot[] {
  const [first] = hosts;
  if (first === undefined) return [];
  if (hosts.some(({ input }) => input.seats !== undefined)) {
    throw new EngineInputError('Round-robin events cannot have group seats');
  }
  hosts.forEach(({ input }) => {
    assertComputable(input);
  });
  const { range, settings } = first.input;
  if (range.end <= range.start || settings.durationMin <= 0) return [];
  const free = hosts.map(({ input }) => (hasHours(input) ? freeTime(input) : []));
  const event = {
    ...first.input,
    existingBookingStarts: hosts.flatMap(({ input }) => input.existingBookingStarts),
  };
  const slots = eventSlots(normalize(free.flat()), event);
  const allowed = hosts.map(({ input }, index) => {
    const own = slots.filter((slot) => covers(free[index] ?? [], slot));
    const kept = input.globalRules === undefined ? own : applyGlobalRules(own, input.globalRules);
    return new Set(kept.map((slot) => slot.start));
  });
  return slots.flatMap((slot) => {
    const hostIds = hosts
      .filter((_host, index) => allowed[index]?.has(slot.start) ?? false)
      .map(({ hostId }) => hostId);
    return hostIds.length === 0 ? [] : [{ ...slot, hostIds }];
  });
}
