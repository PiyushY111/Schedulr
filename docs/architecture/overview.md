# Architecture

Schedulr is a TypeScript monorepo (pnpm workspaces + Turborepo). Four apps run; eleven packages
hold the code they share.

```mermaid
flowchart LR
  Browser -->|HTTPS| Web[apps/web<br/>React SPA]
  Web -->|/api/v1| API[apps/api<br/>Express]
  API --> PG[(PostgreSQL)]
  API --> Redis[(Redis)]
  API -->|enqueue| Redis
  Redis -->|BullMQ jobs| Worker[apps/worker]
  Worker --> PG
  Worker -->|email-delivery queue| Mailer[apps/mailer]
  Mailer -->|SMTP| Mail[Mail servers]
  Worker -->|Calendar API| Google[Google Calendar / Meet]
  API -->|OAuth| Google
```

## Apps

| App           | Role                                                                                                     |
| ------------- | -------------------------------------------------------------------------------------------------------- |
| `apps/web`    | React + Vite SPA: the host dashboard (`/app`), public booking pages (`/:username`), auth and legal pages |
| `apps/api`    | Express REST API under `/api/v1`; sessions, validation, rate limits; never sends mail directly           |
| `apps/worker` | BullMQ consumer: booking side effects, reminders, calendar sync and writes, digests, maintenance         |
| `apps/mailer` | The only process that sends email: MIME build, DKIM signing, delivery, retries, bounce listener          |

## Packages

| Package                    | Role                                                                                 |
| -------------------------- | ------------------------------------------------------------------------------------ |
| `packages/shared`          | Zod schemas and types shared with the browser, env loader, error codes, API envelope |
| `packages/db`              | Prisma schema, migrations, seed, client                                              |
| `packages/scheduling`      | Pure slot engine and time module (no I/O)                                            |
| `packages/jobs`            | Queue names, payload schemas, `createQueue` / `enqueue`                              |
| `packages/cache`           | Redis cache helpers (versioned slot cache)                                           |
| `packages/integrations`    | Google Calendar, Google Meet, Google identity, `.ics` building                       |
| `packages/email-engine`    | Send API, delivery state machine, suppression, bounce parsing, reminders             |
| `packages/email-templates` | React Email templates and preview server                                             |
| `packages/ui`              | Design-system components and tokens                                                  |
| `packages/testing`         | Test factories, fixtures and service helpers                                         |
| `packages/config`          | Shared ESLint, TypeScript, Prettier and Vitest presets                               |

## Rules the code follows

- API modules live in `apps/api/src/modules/<feature>/`: routes → controller (thin) → service
  (logic) → repository. Repositories are the only Prisma callers.
- Apps depend on packages; packages never depend on apps; apps never import each other.
- `packages/scheduling` is pure: no network, database, queue or `process.env`.
- Environment variables are read only through `packages/shared` (`loadEnv` + a Zod schema).
- Errors are thrown as the typed `AppError` family; responses use one envelope:
  `{ success, data }` or `{ success, error: { code, message, requestId } }`.
- `.dependency-cruiser.cjs` enforces these boundaries in CI.

## A booking, end to end

1. The booking page asks `GET /api/v1/public/:username/:event/slots`. The slot engine combines the
   host's schedules, overrides, rules, buffers, limits, existing bookings, holds and Google busy
   times; results are cached in Redis per host and invalidated on any change.
2. The invitee submits the form. The API checks bot protection and rate limits, then inserts the
   booking in one transaction under a per-host advisory lock. A PostgreSQL exclusion constraint on
   active bookings makes an overlap impossible even if two requests race. An idempotency key makes
   retries safe.
3. The same transaction writes an outbox event. The worker picks it up and fans out: confirmation
   emails, the Google Calendar event with a Meet link, reminder jobs, push notifications.
4. Emails are queued to the mailer, which signs and delivers them and records every attempt,
   bounce and open in the message's timeline.

## Data model

| Area          | Models                                                                                                                                             |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Accounts      | User, Session, VerificationToken, NotificationPreference                                                                                           |
| Event types   | EventType, EventTypeSettings, Question                                                                                                             |
| Availability  | Schedule, AvailabilityRule, DateOverride, GlobalRule, VacationPeriod                                                                               |
| Google        | CalendarConnection, Calendar, BusyBlock, UserCalendarSettings                                                                                      |
| Bookings      | Booking, Attendee, Answer, BookingToken, BookingEvent, BookingFeedback, SlotHold                                                                   |
| Special links | SingleUseLink, Poll, PollOption, PollVoter, PollVote, ShareSnippet                                                                                 |
| Email         | EmailMessage, EmailEvent, EmailLink, Suppression, EmailDomain, DkimKey, DmarcReport, DmarcRecord, EmailDailyStat, EmailAlert, NotificationTemplate |
| Notifications | PushSubscription                                                                                                                                   |
| Jobs          | DomainEvent (outbox), ScheduledJob, DeadLetterJob                                                                                                  |

## Guarantees

- **Time.** Every instant is stored as `timestamptz` in UTC; IANA zones are stored separately and
  applied only at the edges ([ADR-0002](../adr/0002-utc-timestamptz-storage.md)).
- **No double-booking.** Exclusion constraint plus advisory lock
  ([ADR-0012](../adr/0012-advisory-lock-for-holds-and-bookings.md)); race tests run 20 times in CI.
- **Secrets at rest.** Google tokens and DKIM keys are encrypted with AES-256-GCM; link tokens are
  stored only as hashes.
- **Jobs never vanish.** Jobs that exhaust their retries are recorded in PostgreSQL
  ([ADR-0007](../adr/0007-dead-letter-jobs-in-postgres.md)).
- **Tenancy.** Every owner route is scoped to the signed-in account; a cross-account test calls
  every route with another account's IDs and expects 404.

## Tech stack

| Layer      | Choice                                                               |
| ---------- | -------------------------------------------------------------------- |
| Web        | React, Vite, React Router, TanStack Query, React Hook Form, Tailwind |
| API        | Node.js 22, Express, Zod, Pino                                       |
| Data       | PostgreSQL, Prisma                                                   |
| Jobs/cache | Redis, BullMQ                                                        |
| Email      | React Email templates, own SMTP delivery with DKIM                   |
| Calendar   | Google Calendar API, Google Meet                                     |
| Testing    | Vitest, Supertest, React Testing Library, Testcontainers, Playwright |
| Delivery   | Docker, GitHub Actions, Render                                       |
