# Multi-host events

Phase 13 adds co-hosts and lets one event type be booked with more than one person. This page
describes the data model, the overlap guarantee and how round robin picks a host. Decisions:
[ADR-0015](../adr/0015-booking-host-exclusion.md) and [ADR-0016](../adr/0016-round-robin-fairness.md).

## Co-hosts

An owner invites a co-host from **Settings → Team** (`/app/settings/team`). The invite email links
to `/auth/invite/:token`. The token is 32 random bytes; only its SHA-256 is stored, and it expires.
Accepting creates a user with the `CO_HOST` role, linked to the owner (`team_owner_id`). A co-host
signs in, connects their own Google Calendar and edits their own availability and personal
settings. Everything else (event types, bookings, links, routing forms, scheduling rules, team) is
the owner's: those API routers sit behind `requireOwner` (403 for a co-host), and the web app hides
them and redirects a co-host to `/app/availability`.

## Event kinds

| `event_types.kind` | Hosts                           | A slot is offered when…               | The booking gets…            |
| ------------------ | ------------------------------- | ------------------------------------- | ---------------------------- |
| `ONE_ON_ONE`       | the owner                       | the owner is free                     | the owner                    |
| `COLLECTIVE`       | every host in `host_assignment` | **all** hosts are free (intersection) | every host                   |
| `ROUND_ROBIN`      | the pool in `host_assignment`   | **any** host is free (union)          | one host, picked by fairness |

For multi-host kinds the busy lookup fails closed: a host whose calendar cannot be read makes a
collective slot disappear, and is skipped for round robin.

## `booking_hosts`

One row per host of a booking: `(booking_id, user_id)` primary key, `role` (`ORGANIZER` or
`HOST`), a copy of the booking's `start_utc`/`end_utc`, and `active` (the booking is `PENDING` or
`CONFIRMED`).

- `bookings.host_id` stays as the organizer pointer (emails, `.ics` ORGANIZER, the Google calendar
  the event is written to). Exactly one `ORGANIZER` row per booking (partial unique index).
- The `booking_host_organizer` trigger inserts the organizer row in the same statement as the
  booking, whatever code path inserts it (API, worker, seed, tests).
- The `booking_host_sync` trigger copies a reschedule, cancel, approval or reassignment onto every
  row of the booking in the same statement. Collective bookings add `HOST` rows beside the organizer.

### The overlap guarantee

```sql
ALTER TABLE booking_hosts ADD CONSTRAINT booking_host_no_overlap
  EXCLUDE USING gist (user_id WITH =, tstzrange(start_utc, end_utc, '[)') WITH &&)
  WHERE (active);
```

No person can hold two active bookings at overlapping times, across every event and every kind,
whether they are the organizer or a host. A violation fails the booking transaction and maps to
`409 SLOT_TAKEN` with alternatives. The application check (slots computed under the advisory lock,
[ADR-0012](../adr/0012-advisory-lock-for-holds-and-bookings.md)) stays as the fast path; the
constraint is the backstop.

### Migration set (M1)

| Migration                                   | Does                                                       |
| ------------------------------------------- | ---------------------------------------------------------- |
| `20261020090000_booking_host_role`          | the `booking_host_role` enum                               |
| `20261020090001_booking_host_expand`        | the table, indexes, FKs and both triggers                  |
| `20261020090002_booking_host_backfill`      | an organizer row for every older booking, batches of 5 000 |
| `20261020090003_booking_host_constraint`    | runs the preflight, then adds `booking_host_no_overlap`    |
| `20261020090004_booking_drop_old_exclusion` | drops `bookings_no_overlap_per_host`                       |

Checks, both must return 0 rows: `packages/db/sql/preflight-booking-host-overlaps.sql` (before the
constraint) and `packages/db/sql/verify-booking-host-parity.sql` (after the backfill, and at any
time). The constraint migration takes `ACCESS EXCLUSIVE` briefly (exclusion constraints cannot be
`NOT VALID`), so run it in a quiet window.

## Round-robin assignment

Inside the booking transaction (`apps/api/src/modules/bookings/round-robin/assign.ts`):

1. Lock the event's `host_assignment` rows (serialises concurrent bookings of the same event).
2. Read who is free at the slot, under the lock.
3. Count each host's bookings of the event in the fairness window: the last 30 days, or since
   round robin was turned on if that is later.
4. `pickHost` (pure, in `packages/scheduling/src/assignment/pick-host.ts`):
   - keep only the highest **priority** present (1 low, 2 medium, 3 high);
   - pick the largest **deficit** `weight / Σweight × (Σassigned + 1) − assigned`;
   - ties: least recently assigned (never-assigned first), then the smallest user id.
5. Record `last_assigned_at` and insert the booking.

If the exclusion constraint refuses the picked host (they were booked through another event
meanwhile), the whole transaction runs again without that host, up to 3 retries. If nobody is
left, the result is `409 SLOT_TAKEN`.

Fairness is checked by `fairness.simulation.test.ts` (100 bookings, 50/30/20 weights, three
seeds: every share within ±10% of its weight share; the run prints the shares) and, after a k6
run, by `infra/load/assignment-shares.sql`.

## Where multi-host stops

- Waitlists ([user flow 12](user-flows.md#12-waitlist)) are for one-host events only.
- A recurring series on a round-robin event gets one host for every occurrence (one free at all
  of them). Every occurrence goes through the same constraint, so a series with a clash is refused
  whole (`SERIES_CONFLICT`).
