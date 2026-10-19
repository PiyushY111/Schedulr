import { intersectAll } from '../../intervals';
import { assertComputable, eventSlots, freeTime, hasHours } from '../compute-slots';
import { EngineInputError } from '../errors';
import { applyGlobalRules } from '../stages/apply-global-rules';
import type { EngineInput, Slot } from '../types';

/**
 * Phase 13 M2: a collective event's hosts. Each input is that host's own schedule (zone, weekly
 * rules, overrides), busy time (Google + every booking they host, padded by its own buffers) and
 * owner-wide rules; `now`, `range` and `settings` are the event's and must match.
 */
export interface CollectiveInput {
  /**
   * The organizer first: their zone sets the event's day boundaries (notice, window, step, the
   * event's daily/weekly limits) and their `existingBookingStarts` count toward those limits
   * (every booking of the event has the organizer as a host).
   */
  hosts: readonly EngineInput[];
}

function assertCollective(hosts: readonly EngineInput[]): void {
  if (hosts.some((input) => input.seats !== undefined)) {
    throw new EngineInputError('Collective events cannot have group seats');
  }
  hosts.forEach(assertComputable);
}

/**
 * The slots every host can take: per host, working time minus busy (stages 1–3, each expanded in
 * that host's zone, so all in UTC), intersected; then the event's stages once (notice, window,
 * step, event limits); then each host's owner-wide rules, so a slot any host's rules refuse
 * (a daily cap, a vacation, a pause) is dropped. Pure; O(n·h) over sorted interval lists.
 */
export function computeCollectiveSlots({ hosts }: CollectiveInput): Slot[] {
  const [organizer] = hosts;
  if (organizer === undefined) return [];
  assertCollective(hosts);
  const { range, settings } = organizer;
  if (range.end <= range.start || settings.durationMin <= 0) return [];
  if (!hosts.every(hasHours)) return [];
  const common = intersectAll(hosts.map(freeTime));
  return hosts.reduce<Slot[]>(
    (slots, input) =>
      input.globalRules === undefined ? slots : applyGlobalRules(slots, input.globalRules),
    eventSlots(common, organizer),
  );
}
