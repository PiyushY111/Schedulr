# 0015. Per-host exclusion constraint on `booking_hosts`

- Status: Accepted
- Date: 2026-10-20

## Context

Until Phase 13 a booking had one host, and `bookings_no_overlap_per_host` (an exclusion constraint
on `bookings.host_id` and the time range) made sure nobody was double-booked. Collective events
put several people on one booking, and round-robin events can give a booking to any of a pool.
The guarantee has to hold per **person**, whether that person organizes the booking or is one of
its hosts, and across every event of the account. The slot check under the advisory lock
([ADR-0012](0012-advisory-lock-for-holds-and-bookings.md)) locks per host but is application code;
a missed path would double-book silently.

## Decision

We will store one `booking_hosts` row per host of a booking (organizer included), with a copy of
the booking's time range and an `active` flag. On top of it we add
`EXCLUDE USING gist (user_id WITH =, tstzrange(start_utc, end_utc, '[)') WITH &&) WHERE (active)`.

- Triggers keep the rows in step with `bookings`: `booking_host_organizer` inserts the organizer
  row with every booking, and `booking_host_sync` copies time, status and organizer changes onto
  every row, in the same statement. No write path can forget them.
- `bookings.host_id` stays as the organizer pointer.
- The rollout is expand → backfill → preflight + constraint → drop the old constraint (M1
  migrations `20261020090000`–`…0004`), with `preflight-booking-host-overlaps.sql` and
  `verify-booking-host-parity.sql` in `packages/db/sql/`.
- The booking service maps the violation to `409 SLOT_TAKEN`; round robin retries without the
  host that clashed ([ADR-0016](0016-round-robin-fairness.md)).

## Alternatives considered

- **Keep the constraint on `bookings` and add a `host_ids uuid[]` column**: an exclusion constraint
  cannot compare array elements to rows of other bookings, so this would not stop a collective
  host from being double-booked through another event.
- **Application checks only**: the advisory lock already serialises most races, but the lock is
  per host and taken in code. A path that forgets it (a worker job, a seed, a future feature)
  would double-book. The database is the only place every path goes through.
- **Rows written by the application instead of triggers**: every insert and update of `bookings`
  would have to remember them. Triggers made the M1 dual-write impossible to miss.

## Consequences

- Positive: no person can hold two overlapping active bookings, from any code path, across one-on-one,
  collective, round-robin, group and recurring bookings.
- Positive: "who is busy" for a host is one indexed query on `booking_hosts (user_id, start_utc)`.
- Negative: two triggers on `bookings` add a little write cost, and the logic lives in SQL, not
  TypeScript (covered by integration tests against real Postgres).
- Negative: adding the constraint takes `ACCESS EXCLUSIVE` briefly; it cannot be added `NOT VALID`.
- Follow-ups: none. The old `bookings_no_overlap_per_host` was dropped in the same set because
  nothing was live yet; on a live database, ship the drop in the next deploy after the parity check
  passes.
