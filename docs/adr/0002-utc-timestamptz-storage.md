# 0002. Store all times as UTC timestamptz; IANA zones stored separately

- Status: Accepted
- Date: 2026-09-29

## Context

Owners and invitees are in different time zones, availability is defined in the owner's local wall
time, and daylight saving transitions create gaps (spring forward) and repeats (fall back). Mixing
local and absolute times in storage causes off-by-an-hour bugs that are hard to detect. The build
plan lists this as a non-negotiable: "all times are timestamptz in UTC with IANA zones stored
separately".

## Decision

- Every instant is stored as PostgreSQL `timestamptz` in UTC. The Prisma schema convention is
  `@db.Timestamptz(3)` for every timestamp (see the header comment in
  `packages/db/prisma/schema.prisma`; `DeadLetterJob.failedAt` follows it).
- Instant columns in the data model carry a `Utc` suffix where the meaning matters (for example
  `startUtc` and `endUtc` on `Booking` and `BusyBlock` in the build plan data model).
- Time zones are stored separately as IANA names (for example `User.timeZone`, added in Phase 2), never as fixed
  offsets.
- All zone math goes through one time module built on Luxon in `packages/scheduling`, which has no
  I/O. It converts local wall-time ranges to UTC for any IANA zone, handling spring-forward gaps,
  fall-back repeats, and 24:00 ends (Phase 4).

## Alternatives considered

- **`timestamp` without time zone plus a zone column**: the database cannot compare or range-check
  values correctly across zones, and exclusion constraints over local times are wrong across DST.
- **Storing fixed UTC offsets**: offsets change with DST and law, so a stored offset is stale for
  future events.
- **date-fns-tz or native `Intl` only**: possible, but Luxon's zone-aware `DateTime` gives clearer
  DST semantics; wrapping it in one module keeps the choice replaceable.

## Consequences

- Comparisons, range overlaps, and the booking exclusion constraint work on absolute instants.
- Rendering always needs a target zone (the viewer's or the recipient's), so UIs and emails must
  pass it explicitly.
- Luxon is not yet a dependency; it is added to `packages/scheduling` when the time module is built.
- Code outside the time module must not do its own zone arithmetic; reviews should enforce this.
