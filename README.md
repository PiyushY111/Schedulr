# Scheduler

A self-hosted, single-owner scheduling app (Calendly-style): public booking pages, Google Calendar
and Meet, and its own email engine. TypeScript monorepo — React web app, Express API, BullMQ worker.

## Prerequisites

- **Node 22** — `nvm use` (reads `.nvmrc`; 22.22.1 or newer)
- **pnpm** — `corepack enable` (the version is pinned in `package.json`)
- **Docker** — Docker Desktop or any running Docker daemon

## Quick start

```bash
pnpm install     # dependencies + Prisma client
pnpm bootstrap   # checks Node/Docker, creates .env, starts Postgres/Redis/Mailpit, migrates, seeds
pnpm dev         # web, API and worker in watch mode
```

`pnpm bootstrap` is safe to re-run and never overwrites an existing `.env`. (Don't use `pnpm setup` —
that's a pnpm built-in.)

| Service    | URL                                                                 |
| ---------- | ------------------------------------------------------------------- |
| Web        | http://localhost:5173                                               |
| API        | http://localhost:3100 — `/health` (liveness), `/ready` (DB + Redis) |
| API routes | http://localhost:3100/api/v1 (the web dev server proxies `/api`)    |
| Bull Board | http://localhost:3100/admin/queues (when `BULL_BOARD_ENABLED=true`) |
| Mailpit    | http://localhost:8025 (catches all dev email; SMTP on `:1025`)      |
| Postgres   | `postgresql://scheduler:scheduler@localhost:5432/scheduler`         |
| Redis      | `redis://localhost:6390`                                            |

## Scripts

| Command                                     | What it does                                     |
| ------------------------------------------- | ------------------------------------------------ |
| `pnpm dev`                                  | Run all apps in watch mode                       |
| `pnpm build`                                | Build every app and package                      |
| `pnpm lint` / `pnpm typecheck`              | ESLint / `tsc --noEmit` across the repo          |
| `pnpm test` / `pnpm test:coverage`          | Vitest across the repo (needs Docker, see below) |
| `pnpm format` / `pnpm format:check`         | Prettier write / check                           |
| `pnpm depcruise`                            | Enforce package boundaries                       |
| `pnpm infra:up` / `infra:down` / `infra:ps` | Start / stop / list the dev services             |
| `pnpm infra:logs`                           | Follow service logs                              |
| `pnpm infra:reset`                          | Stop services **and delete their data volumes**  |
| `pnpm db:migrate` / `db:migrate:create`     | Create + apply a dev migration / create only     |
| `pnpm db:migrate:deploy`                    | Apply pending migrations (CI, production)        |
| `pnpm db:seed` / `db:studio` / `db:reset`   | Seed / open Prisma Studio / drop and re-migrate  |
| `pnpm db:check-drift`                       | Fail if the schema and migrations disagree       |

## Repo layout

```
client/     web (React + Vite), embed, ui (component library)
server/     api (Express), worker (BullMQ), mailer; db (Prisma), jobs (queue contracts),
            scheduling, email-engine, email-templates, integrations
shared/     shared (env, errors, API envelope), config, testing
infra/      compose/ (dev services), scripts/ (bootstrap), docker/, deploy/
docs/       BUILD_PLAN.md, adr/, architecture/, product-brief.md
```

Apps depend on packages, never on each other; `server/scheduling` has no I/O; env is read only
through `shared/shared`. See [docs/BUILD_PLAN.md](docs/BUILD_PLAN.md) for the full plan and
[docs/adr/](docs/adr/README.md) for key decisions.

## Testing

- Unit and integration tests use Vitest; API tests use Supertest.
- Integration tests start their own throwaway Postgres and Redis with Testcontainers, so **Docker
  must be running**. They never touch your dev database.
- To reuse existing services instead, set `TEST_DATABASE_URL` and `TEST_REDIS_URL` and run one
  package at a time (tests truncate tables).
- CI (`.github/workflows/ci.yml`) runs format, lint, typecheck, boundaries, build, tests with
  coverage, and commitlint on every pull request.

## Troubleshooting

- **Docker is not running** — start Docker Desktop, then re-run `pnpm bootstrap`.
- **Port already in use** — see what holds it with `lsof -i :5432` (or `:6390`, `:3100`, `:5173`).
  Stop the other process, or change `API_PORT` / the compose port mapping and the matching URL in
  `.env`.
- **Wrong Node version** — `nvm use`; `engine-strict` blocks installs on other versions.
- **Start from a clean database** — `pnpm infra:reset && pnpm bootstrap`. This deletes all local
  Postgres and Redis data.
