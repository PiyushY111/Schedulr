# 0007. Dead-letter jobs persisted in PostgreSQL

- Status: Accepted
- Date: 2026-09-29

## Context

BullMQ jobs (email, reminders, calendar sync and writes, maintenance) retry with backoff, but some
fail permanently: they exhaust their attempts or carry a payload that can never be valid. These
failures must be visible and inspectable long enough to investigate and replay. BullMQ's own failed
set lives in Redis and is trimmed by `removeOnFail: { age: 7 days }` (`server/jobs/src/defaults.ts`).
Where to store dead letters was open decision D3 in the Phase 1 plan.

## Decision

- Store permanently failed jobs in a PostgreSQL table, `DeadLetterJob` (mapped to
  `dead_letter_jobs`), the first Prisma model in `server/db/prisma/schema.prisma`. It records
  `queue`, `jobId`, `name`, `data` (JSON), `failedReason`, `stacktrace`, `attemptsMade`, and
  `failedAt` (`timestamptz(3)`), with a unique `(queue, jobId)` and an index on `failedAt`.
- `server/worker/src/worker-factory.ts` listens for `failed` events and calls `recordDeadLetter()`
  (`server/worker/src/dead-letter.ts`) when the job is exhausted (`attemptsMade >= attempts`) or
  unrecoverable. Invalid payloads (`JobPayloadError`) are converted to BullMQ `UnrecoverableError`,
  so they skip retries.
- The write is an upsert on `(queue, jobId)`, so a repeated failure updates the row instead of
  duplicating it. If the database write fails, the error is logged, not thrown.
- The `maintenance` queue runs `purge-dead-letters` daily at 03:00 UTC, deleting rows older than
  30 days by default (`olderThanDays`, validated between 1 and 365).
- dependency-cruiser allows the worker's dead-letter module to import `@scheduler/db` directly.

## Alternatives considered

- **BullMQ failed set only**: no extra storage, but it lives in Redis, is trimmed after 7 days, is
  lost if Redis is flushed, and cannot be queried alongside business data.
- **A separate dead-letter queue in Redis**: same durability and query limits as the failed set.
- **Log-only** (Pino): searchable in a log stack, but not replayable and not easy to show in the app.

## Consequences

- Dead letters survive Redis restarts and flushes and can be queried with SQL or shown in an admin
  view later.
- The worker depends on PostgreSQL to record failures; if both the job and the database fail, only
  the log line remains.
- Payloads are stored as JSON in the database, so job payloads must not contain secrets.
- Retention is enforced by the scheduled purge, not by BullMQ.
