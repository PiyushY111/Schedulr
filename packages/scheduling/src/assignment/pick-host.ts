import type { EpochMs } from '../time';

/** Phase 13 M3: a host free at the slot, with what round robin weighs. */
export interface HostCandidate {
  userId: string;
  /** 1 low · 2 medium · 3 high: only the highest priority present is considered. */
  priority: number;
  /** Relative share of bookings (1–1000). */
  weight: number;
  /** When this host was last given a booking of the event (null: never). */
  lastAssignedAt: EpochMs | null;
  /** Bookings of the event this host got in the fairness window (D4: rolling 30 days). */
  assignedCount: number;
}

const EPSILON = 1e-9;

/** Never assigned first, then the earliest assignment. */
function byRecency(a: HostCandidate, b: HostCandidate): number {
  if (a.lastAssignedAt === b.lastAssignedAt) return 0;
  if (a.lastAssignedAt === null) return -1;
  if (b.lastAssignedAt === null) return 1;
  return a.lastAssignedAt - b.lastAssignedAt;
}

const byId = (a: HostCandidate, b: HostCandidate) =>
  a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0;

/**
 * Who gets the booking (pure, deterministic): the highest priority present; among those, the
 * largest fairness deficit (`weight / Σweight × (Σassigned + 1) − assigned`, ties within 1e-9);
 * then the least recently assigned (never first); then the smallest user id. Null when nobody
 * is free.
 */
export function pickHost(candidates: readonly HostCandidate[]): string | null {
  if (candidates.length === 0) return null;
  const top = Math.max(...candidates.map((candidate) => candidate.priority));
  const group = candidates.filter((candidate) => candidate.priority === top);
  const totalWeight = group.reduce((sum, candidate) => sum + candidate.weight, 0);
  const totalAssigned = group.reduce((sum, candidate) => sum + candidate.assignedCount, 0);
  const deficit = (candidate: HostCandidate) =>
    (candidate.weight / totalWeight) * (totalAssigned + 1) - candidate.assignedCount;
  const best = Math.max(...group.map(deficit));
  const [winner] = group
    .filter((candidate) => best - deficit(candidate) <= EPSILON)
    .sort((a, b) => byRecency(a, b) || byId(a, b));
  return winner?.userId ?? null;
}
