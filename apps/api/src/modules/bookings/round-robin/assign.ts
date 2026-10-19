import { pickHost } from '@scheduler/scheduling';
import type { EpochMs } from '@scheduler/scheduling';

import { SlotTakenError } from '../booking-db-errors';

import type { RoundRobinTx } from './round-robin.repository';

const DAY_MS = 86_400_000;
/** D4: fairness counts the last 30 days of bookings of the event. */
export const FAIRNESS_WINDOW_MS = 30 * DAY_MS;
/** D5: retry the whole transaction up to 3 times, each time without the host that clashed. */
export const ROUND_ROBIN_RETRIES = 3;

export interface AssignInput {
  eventTypeId: string;
  now: EpochMs;
  /** Hosts free at the slot right now (read under the locks, inside the transaction). */
  candidates: () => Promise<readonly string[]>;
  /** Hosts an earlier attempt clashed with (D5), and hosts never to pick (a reassignment). */
  excluded: ReadonlySet<string>;
}

/**
 * Phase 13 M3, in the booking transaction: lock the event's assignments, read who is free and
 * the fairness counts, and pick by priority → weight deficit → recency. Records the assignment
 * time. Nobody left → SlotTakenError (409 SLOT_TAKEN with alternatives).
 */
export async function assignRoundRobinHost(
  tx: { roundRobin: RoundRobinTx },
  { eventTypeId, now, candidates, excluded }: AssignInput,
): Promise<string> {
  const { assignments, roundRobinSince } = await tx.roundRobin.lockAssignments(eventTypeId);
  const free = new Set(await candidates());
  const since = Math.max(now - FAIRNESS_WINDOW_MS, roundRobinSince ?? 0);
  const counts = await tx.roundRobin.assignedCounts(eventTypeId, since);
  const picked = pickHost(
    assignments
      .filter(({ userId }) => free.has(userId) && !excluded.has(userId))
      .map((assignment) => ({ ...assignment, assignedCount: counts.get(assignment.userId) ?? 0 })),
  );
  if (picked === null) throw new SlotTakenError();
  await tx.roundRobin.markAssigned(eventTypeId, picked, now);
  return picked;
}

/** The host an attempt assigned (set by the attempt, read when its transaction fails). */
export interface AttemptHost {
  id: string | null;
}

/**
 * D5: run the booking transaction; if the exclusion constraint refuses the host it picked (they
 * got busy through another event meanwhile), run it again without that host, up to 3 retries.
 * Attempts that picked nobody (one-host events) are never retried.
 */
export async function retryingRoundRobin<T>(
  attempt: (excluded: ReadonlySet<string>, assigned: AttemptHost) => Promise<T>,
): Promise<T> {
  const excluded = new Set<string>();
  for (let retry = 0; ; retry += 1) {
    const assigned: AttemptHost = { id: null };
    try {
      return await attempt(excluded, assigned);
    } catch (error) {
      const clashed = assigned.id;
      if (!(error instanceof SlotTakenError) || clashed === null || retry >= ROUND_ROBIN_RETRIES)
        throw error;
      excluded.add(clashed);
    }
  }
}
