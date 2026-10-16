# 0012. One per-host advisory lock for durable holds and bookings

- Status: Accepted
- Date: 2026-10-16

## Context

Phase 11 adds durable slot holds (`slot_holds`): a poll's options until its deadline, a snippet's
times for up to 24 h. A hold must hide its time from everyone else, and a booking must never land
on held time unless it consumes its own hold. Bookings are already protected by an exclusion
constraint on `bookings`, but that constraint cannot see a second table. Without coordination,
a hold and a booking of the same time can both pass their checks and both commit.

## Decision

We will serialize hold creation and booking writes with the per-host advisory lock that Phase 6
bookings and reschedules already take: `pg_advisory_xact_lock(hashtext('booking:' || hostId))`.

- `createDurableHoldRepository().withHostLock` takes the lock, then checks active bookings (with
  buffers) and active holds before inserting. Otherwise it answers 409 `SLOT_TAKEN` / `SLOT_HELD`.
- The booking transaction takes the same lock, then checks active holds. A booking may consume
  its own hold (a poll's chosen option, a snippet's signed time), or the owner may book over one
  explicitly ("Book anyway").
- The per-owner hold cap (`MAX_ACTIVE_HOLDS_PER_OWNER`) is counted under the same lock.
- An exclusion constraint per source (`slot_hold_no_overlap_per_source`) remains as a sanity net.
- A hold is active only while `released_at IS NULL AND expires_at > now`, decided at read time.
  `created_at` and `released_at` both come from the app clock.

## Alternatives considered

- **A second lock key for holds**: two different keys do not serialize against each other, so the
  race stays open.
- **Holds as rows in `bookings` (a TENTATIVE status)**: the booking exclusion constraint would cover
  them, but every booking query, email trigger and calendar write would need to skip tentative
  rows. Holds also have different lifetimes and owners (polls, snippets).
- **`SERIALIZABLE` transactions**: correct, but retries on serialization failure would spread
  across every booking path, and contention errors are harder to map to clear 409s.

## Consequences

- Positive: one serialization point per host for every write that claims time. The races are
  covered by tests run 20× in CI (`pnpm test:races`).
- Negative: hold creation and bookings for one host queue behind each other. That is acceptable
  for a single-owner app; it would need revisiting for high-volume multi-host scheduling.
- Follow-ups: Phase 13 waitlist offers reuse durable holds and must take the same lock.
