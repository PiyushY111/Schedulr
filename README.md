# Schedulr

Let people book time with you, without the back-and-forth. Schedulr gives every account a public
booking page, checks real availability and Google Calendar before offering a time, and sends its
own confirmation and reminder emails.

**Production URL:** https://schedulr.piyushydv.com

## Features

- Booking pages with time-zone detection, custom questions, guests, and reschedule or cancel links
  in every email.
- Event types with buffers, notice periods, booking windows and daily or weekly limits.
- Weekly availability, date overrides, vacations, holidays and global scheduling rules.
- Google Calendar sync and automatic Google Meet links.
- Single-use links, one-off meetings, group polls and shareable time snippets.
- Group events with seat limits, and events where each booking waits for the owner's approval.
- An embed script (inline, popup or floating badge) for any website, plus QR codes and link
  previews from one Share & embed panel.
- Confirmation, reminder, follow-up and digest emails, plus browser push notifications.
- Double-booking is impossible: the database refuses overlapping bookings.
- Bot protection and rate limits on every public endpoint; an admin area for email delivery.

## Tech stack

TypeScript monorepo (pnpm + Turborepo) · React, Vite, TanStack Query, Tailwind · Node.js 22,
Express, Zod · PostgreSQL, Prisma · Redis, BullMQ · own SMTP email engine with DKIM · Vitest,
Playwright · Docker, GitHub Actions, AWS (EC2, ECR, SSM), Caddy.

## Quick start

Requires Node 22, pnpm (`corepack enable`), and PostgreSQL + Redis (Docker or local installs).

```bash
pnpm install
pnpm bootstrap   # creates .env, starts dev services, migrates and seeds
pnpm dev         # web on :5173, API on :3100, worker and mailer
```

Open http://localhost:5173 and create an account. With the default `.env`, emails land in Mailpit
at http://localhost:8025. Full setup, commands and testing: [docs/getting-started.md](docs/getting-started.md).

## Project structure

```
apps/
  web/        React SPA: host dashboard and public booking pages
  api/        Express REST API (/api/v1)
  worker/     Background jobs: bookings, reminders, calendar sync, digests
  mailer/     Email delivery: DKIM signing, retries, bounce handling
packages/
  shared/     Schemas, types, env loader, error codes shared with the browser
  db/         Prisma schema and migrations
  scheduling/ Pure slot engine and time-zone module
  jobs/       Queue names and job payloads
  email-engine/, email-templates/, integrations/, cache/, ui/, testing/, config/
e2e/          Playwright end-to-end tests
infra/        Dockerfiles, AWS stack (CloudFormation, Compose, Caddy), dev services
docs/         Product, architecture, security, deployment and runbooks
```

Apps depend on packages, never on each other; the boundaries are enforced in CI.

## Common commands

| Command                        | What it does                          |
| ------------------------------ | ------------------------------------- |
| `pnpm dev`                     | Run every app in watch mode           |
| `pnpm build`                   | Build everything                      |
| `pnpm lint` / `pnpm typecheck` | Lint / type-check the repo            |
| `pnpm test`                    | Run the test suites                   |
| `pnpm e2e`                     | Playwright end-to-end tests           |
| `pnpm db:migrate`              | Create and apply a database migration |

## Deployment

Production runs on one AWS EC2 instance ([`infra/aws/`](infra/aws/)): Docker Compose runs Caddy
(HTTPS, the web app and embed site), the API, worker and mailer, and Redis, with Amazon RDS PostgreSQL
and the Resend email API. Pushes to `main` deploy after CI passes. Step-by-step guide:
[docs/deployment/production.md](docs/deployment/production.md).

## Documentation

Everything else is in [docs/](docs/README.md): product overview, architecture, security,
deployment, runbooks and architecture decision records.

## License

[MIT](LICENSE). Third-party code included in this repo is listed in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
