import type { GroupSession, Slot } from '../types';

/**
 * Stage 8 (Phase 12, GROUP events): `open` slots would start a new session and get the full
 * `seatLimit`; `sessions` are the existing sessions still offered, with their own seats left.
 * Full sessions are dropped; the result is sorted by start.
 */
export function applySeats(
  open: readonly Slot[],
  sessions: readonly GroupSession[],
  seatLimit: number,
): Slot[] {
  const joinable = sessions
    .filter((session) => session.seatsLeft > 0)
    .map(({ start, end, seatsLeft }) => ({ start, end, seatsLeft }));
  const taken = new Set(joinable.map((session) => session.start));
  const fresh = open
    .filter((slot) => !taken.has(slot.start))
    .map(({ start, end }) => ({ start, end, seatsLeft: seatLimit }));
  return [...fresh, ...joinable].sort((a, b) => a.start - b.start);
}
