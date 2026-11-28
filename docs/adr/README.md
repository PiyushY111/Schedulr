# Architecture Decision Records

This folder records the significant architectural decisions for the scheduler: what was decided,
why, what else was considered, and what it costs. ADRs are append-only. To change a decision, add a
new ADR that supersedes the old one and update the old one's status.

## Format

Each ADR is a numbered Markdown file (`NNNN-short-title.md`) based on
[0000-template.md](0000-template.md), with a status (Proposed, Accepted, Deprecated, or Superseded),
a date, and four sections: Context, Decision, Alternatives considered, Consequences.

## Index

| #    | Title                                                                                          | Status     | Date       |
| ---- | ---------------------------------------------------------------------------------------------- | ---------- | ---------- |
| 0000 | [Template](0000-template.md)                                                                   | -          | -          |
| 0001 | [PostgreSQL over MongoDB](0001-postgresql-over-mongodb.md)                                     | Accepted   | 2026-09-29 |
| 0002 | [Store all times as UTC timestamptz](0002-utc-timestamptz-storage.md)                          | Accepted   | 2026-09-29 |
| 0003 | [pnpm + Turborepo monorepo](0003-pnpm-turborepo-monorepo.md)                                   | Accepted   | 2026-09-29 |
| 0004 | [Own email engine](0004-own-email-engine.md)                                                   | Accepted   | 2026-09-29 |
| 0005 | [Web-only client](0005-web-only.md)                                                            | Accepted   | 2026-09-29 |
| 0006 | [Google-only integrations](0006-google-only-integrations.md)                                   | Accepted   | 2026-09-29 |
| 0007 | [Dead-letter jobs persisted in PostgreSQL](0007-dead-letter-jobs-in-postgres.md)               | Accepted   | 2026-09-29 |
| 0008 | [Shared `packages/jobs` for queue contracts](0008-shared-jobs-package.md)                      | Accepted   | 2026-09-29 |
| 0009 | [Cloudinary for avatars](0009-cloudinary-for-avatars.md)                                       | Superseded | 2026-09-29 |
| 0010 | [Google Calendar sync strategy](0010-google-calendar-sync-strategy.md)                         | Proposed   | 2026-09-30 |
| 0011 | [Hidden event types for one-offs and polls](0011-hidden-event-types-for-one-offs-and-polls.md) | Accepted   | 2026-10-16 |
| 0012 | [One advisory lock for holds and bookings](0012-advisory-lock-for-holds-and-bookings.md)       | Accepted   | 2026-10-16 |
| 0013 | [Multi-user accounts with an operator admin](0013-multi-user-accounts.md)                      | Accepted   | 2026-10-16 |
| 0014 | [S3-compatible storage for avatars and backups](0014-s3-compatible-storage.md)                 | Accepted   | 2026-10-17 |
| 0015 | [Per-host exclusion constraint on `booking_hosts`](0015-booking-host-exclusion.md)             | Accepted   | 2026-10-20 |
| 0016 | [Round-robin fairness: priority, weight deficit, recency](0016-round-robin-fairness.md)        | Accepted   | 2026-10-20 |
| 0017 | [Amazon RDS for PostgreSQL, backed up twice a month](0017-rds-postgres.md)                     | Accepted   | 2026-11-28 |
