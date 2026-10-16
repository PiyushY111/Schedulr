# Getting started

## Prerequisites

- **Node 22**: `nvm use` reads `.nvmrc`.
- **pnpm**: `corepack enable`; the version is pinned in `package.json`.
- **PostgreSQL 16+ and Redis 7+**: either `pnpm infra:up` (Docker) or local installs
  (for example `brew install postgresql redis`).

## First run

```bash
pnpm install       # dependencies and the Prisma client
pnpm bootstrap     # creates .env from .env.example, starts the dev services, migrates and seeds
pnpm dev           # web, API, worker and mailer in watch mode
```

`pnpm bootstrap` is safe to re-run and never overwrites an existing `.env`.

| Service    | URL                                                                 |
| ---------- | ------------------------------------------------------------------- |
| Web        | http://localhost:5173                                               |
| API        | http://localhost:3100 (`/health`, `/ready`, routes under `/api/v1`) |
| Bull Board | http://localhost:3100/admin/queues (admin accounts only)            |
| Mailpit    | http://localhost:8025 (catches all mail with the default `.env`)    |

## Configuration

`.env.example` holds only the values that differ from the built-in defaults; every setting and its
default is defined and documented in `packages/shared/src/env/`. The API, worker and mailer refuse
to start with a clear message when a value is missing or invalid.

**Sending real email locally.** By default mail goes to Mailpit. To send through a real mailbox
(for example Gmail with an App password), add:

```bash
SMTP_RELAY_HOST=smtp.gmail.com
SMTP_RELAY_PORT=587
SMTP_RELAY_USER=you@gmail.com
SMTP_RELAY_PASS=<16-character App password>
EMAIL_DEFAULT_DOMAIN=gmail.com
EMAIL_FROM_LOCAL_PART=you
```

Or use the same Resend API key as production: `MAIL_DELIVERY_MODE=resend` and
`RESEND_API_KEY=re_...` (the From domain must be verified in Resend).

The worker and the mailer must be running (`pnpm dev` starts both) for any email to leave.

**Admin access.** Set `ADMIN_EMAILS` to your address. Once that account's email is verified it can
open the Email section and Bull Board.

## Commands

| Command                                   | What it does                                 |
| ----------------------------------------- | -------------------------------------------- |
| `pnpm dev`                                | Run every app in watch mode                  |
| `pnpm build`                              | Build every app and package                  |
| `pnpm lint` / `pnpm typecheck`            | ESLint / TypeScript across the repo          |
| `pnpm format` / `pnpm format:check`       | Prettier write / check                       |
| `pnpm depcruise`                          | Enforce the dependency boundaries            |
| `pnpm test` / `pnpm test:coverage`        | Vitest across the repo                       |
| `pnpm e2e`                                | Playwright end-to-end tests                  |
| `pnpm db:migrate` / `db:migrate:create`   | Create and apply a migration / create only   |
| `pnpm db:migrate:deploy`                  | Apply pending migrations (CI and production) |
| `pnpm db:seed` / `db:studio` / `db:reset` | Seed / Prisma Studio / drop and re-migrate   |
| `pnpm db:check-drift`                     | Fail if the schema and migrations disagree   |
| `pnpm infra:up` / `infra:down`            | Start / stop the Docker dev services         |
| `pnpm infra:reset`                        | Stop the services **and delete their data**  |

## Tests

- Vitest everywhere; Supertest for HTTP; React Testing Library for the web app; Playwright for
  end-to-end flows.
- Tests live in `__tests__/` next to the code they cover.
- Integration tests start throwaway Postgres and Redis containers with Testcontainers. To use
  services you already run instead, point the tests at a separate database and Redis index and run
  one package at a time (tests truncate tables):

  ```bash
  export TEST_DATABASE_URL=postgresql://scheduler:scheduler@localhost:5432/scheduler_test
  export TEST_REDIS_URL=redis://localhost:6379/13
  pnpm --filter @scheduler/api test
  ```

- CI (`.github/workflows/ci.yml`) runs formatting, lint, typecheck, boundaries, build, tests with
  coverage, race tests, end-to-end tests and commitlint on every pull request.

## Troubleshooting

| Problem                       | Fix                                                                               |
| ----------------------------- | --------------------------------------------------------------------------------- |
| Port already in use           | `lsof -i :3100` (or `:5173`, `:5432`, `:6379`), stop the other process            |
| Booking page says "not found" | The account's email isn't verified yet; open the link from the verification email |
| No emails arrive              | Check the worker and mailer are running, then Mailpit or your relay settings      |
| Wrong Node version            | `nvm use`; `engine-strict` blocks installs on other versions                      |
| Start from a clean database   | `pnpm infra:reset && pnpm bootstrap` (deletes all local data)                     |
