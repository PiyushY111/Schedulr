# 0001. PostgreSQL over MongoDB

- Status: Accepted
- Date: 2026-09-29

## Context

The core promise of a scheduler is that a slot can be booked only once. Concurrent invitees can race
for the same slot, and a reschedule must release one slot and take another without ever losing or
duplicating either. The build plan makes this a non-negotiable: "a PostgreSQL exclusion constraint on
active bookings per host makes overlaps impossible". The data is also strongly relational (users,
event types, availability, bookings, attendees, calendar connections, email messages).

## Decision

We will use PostgreSQL 16 as the only primary datastore, accessed through Prisma, with raw SQL
migrations where Prisma cannot express a feature.

- Booking creation re-checks the slot, limits, and notice period inside a transaction; reschedule is
  one atomic transaction.
- Overlaps are prevented by the database itself: a `btree_gist` exclusion constraint on active
  bookings per host (Phase 6). An exclusion violation maps to `409 SLOT_TAKEN`.
- The baseline raw migration `20260929000000_extensions` already enables `btree_gist` (for that
  constraint) and `citext` (for case-insensitive email and username in Phase 2).
- Local dev runs `postgres:16.15-alpine` from `infra/compose/docker-compose.dev.yml`.

## Alternatives considered

- **MongoDB**: flexible documents and multi-document transactions, but no equivalent of an exclusion
  constraint over time ranges. Double-booking prevention would rely on application locks or
  unique-key tricks that do not cover arbitrary overlaps.
- **PostgreSQL with application-level locking only** (for example a Redis lock per host): workable,
  but a bug or a missed code path can still write overlapping rows. A constraint cannot be bypassed.
- **MySQL**: transactional and relational, but no exclusion constraints or range types.

## Consequences

- Double-booking is impossible at the storage layer, independent of application code paths, and is
  testable (50 parallel requests produce exactly one booking).
- Relational integrity, joins, and transactions come for free across the whole data model.
- Some schema features (exclusion constraints, extensions) live in raw SQL migrations alongside
  Prisma migrations, so contributors must know both.
- Integration tests need a real PostgreSQL (Testcontainers), not an in-memory fake.
