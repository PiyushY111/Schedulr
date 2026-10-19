# 0016. Round-robin fairness: priority, weight deficit, recency

- Status: Accepted
- Date: 2026-10-20

## Context

A round-robin event offers a slot when any host in its pool is free, then gives the booking to one
of them. Owners want to say "Asha takes half, Ben 30%, Chen 20%", and sometimes "Asha first
whenever she is free". Phase 13 sets the exit criterion that 100 bookings split within ±10% of the
weights. The choice must be deterministic (testable, explainable to the owner) and safe when two
invitees book the same event at once.

## Decision

We will pick the host in the booking transaction with a pure function, `pickHost`
(`packages/scheduling/src/assignment/pick-host.ts`), over the hosts free at the slot:

1. Keep only the highest priority present (1 low, 2 medium, 3 high).
2. Pick the largest deficit `weight / Σweight × (Σassigned + 1) − assigned`, where `assigned` counts
   the host's bookings of the event in the last 30 days (or since round robin was enabled, if later).
3. Ties within 1e-9: the least recently assigned (never-assigned first), then the smallest user id.

The service (`apps/api/src/modules/bookings/round-robin/assign.ts`) locks the event's
`host_assignment` rows first, so concurrent bookings of one event are counted one after another.
If the per-host exclusion constraint ([ADR-0015](0015-booking-host-exclusion.md)) refuses the pick,
the transaction runs again without that host, up to 3 retries, then answers `409 SLOT_TAKEN`.

## Alternatives considered

- **Random weighted choice**: easy, but 100 draws at 50/30/20 often land outside ±10% and the
  result cannot be reproduced or explained.
- **Plain rotation (least recently assigned)**: ignores weights.
- **Counting all time**: a host added later would get every booking until they caught up. A
  rolling 30-day window lets new and returning hosts join the rotation quickly.
- **Optimistic pick without the lock**: two parallel bookings would read the same counts and pick
  the same host; one would then hit the constraint and retry, which wastes work and skews shares.

## Consequences

- Positive: shares converge on the weights; the simulation gives exactly 50/30/20 for 100
  bookings at seeds 1, 7 and 42, and 33.3% each for equal weights.
- Positive: deterministic, so the owner's "why did Ben get this?" has an answer.
- Negative: hosts who are free less often get fewer bookings than their weight; nothing makes it
  up to them (by design: the slot only goes to someone free).
- Negative: the event-level lock serialises bookings of one round-robin event.
- Follow-ups: the k6 run (`infra/load/round-robin-and-collective.k6.js`) and
  `infra/load/assignment-shares.sql` check the shares under load.
