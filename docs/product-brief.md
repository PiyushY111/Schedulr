# Product brief

A self-hosted, single-owner scheduling app in the spirit of Calendly: one person runs their own instance on their own domain, publishes booking links, and invitees book time that is checked against real availability and real Google calendars.

Build order and phase details live in [BUILD_PLAN.md](./BUILD_PLAN.md). Flows, screens and tokens are in [architecture/](./architecture/).

## Problem

- Hosted schedulers own the owner's calendar data, invitee data and email reputation, and gate core features (buffers, limits, routing, branding) behind paid tiers.
- Existing self-hosted options are usually multi-tenant platforms that are heavy to run for one person.
- Double-bookings, wrong time zones around DST changes and confirmation emails that land in spam are the failures that make people stop trusting a scheduler.

## Vision

- One owner, one instance, one domain. Everything (bookings, calendar tokens, email sending) stays on infrastructure the owner controls.
- Correctness first: overlaps are impossible at the database level (PostgreSQL exclusion constraint), all times are stored as UTC `timestamptz` with IANA zones stored separately, and the slot engine is pure and heavily tested.
- The app sends its own email (own SMTP delivery with DKIM, own bounce handling), so deliverability is measurable rather than delegated.
- Web-only: a responsive SPA for the owner dashboard and public booking pages.

## Users

| User                 | Who                                                                 | Needs                                                                                                  | Arrives in |
| -------------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ---------- |
| Owner                | The single person who installs and runs the instance                | Private dashboard, event types, availability, Google Calendar sync, trustworthy emails, low ops burden | Phase 2    |
| Invitee              | Anyone with a booking link; no account                              | Fast booking in their own time zone, clear confirmation, reschedule/cancel from email, keyboard/mobile | Phase 6    |
| Co-host              | Someone the owner invites to share collective or round-robin events | Own Google calendars and own availability; no access to owner settings                                 | Phase 13   |
| Developer/automation | The owner's scripts and tools                                       | Scoped API keys, signed webhooks, OpenAPI docs                                                         | Phase 14   |

## Scope by release

### v1 — Core booking (Phases 1–8)

| Phase | Delivers                                                                                                                                                                    |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1     | Foundation: monorepo, local stack (Postgres, Redis, Mailpit, MinIO), API skeleton, web shell with `/auth`, `/app`, `/:username`, BullMQ queues with dead-letter records, CI |
| 2     | Owner account: signup only when no owner exists, login, email verification, password reset, Google sign-in, sessions, profile, preferences, avatar                          |
| 3     | Event types and availability: event CRUD and settings, weekly schedules, date overrides                                                                                     |
| 4     | Slot engine and time zones: DST-safe time module, pure slot pipeline, cached public slots API                                                                               |
| 5     | Google Calendar and Meet: OAuth, busy-time import, calendar writes, Meet links, locations                                                                                   |
| 6     | Booking flow: public profile and booking pages, safe booking transaction, `.ics`, manage links (reschedule/cancel), owner bookings list                                     |
| 7     | Own email engine and reminders: templates, DKIM, direct-to-MX delivery, bounce listener, suppression, reminders                                                             |
| 8     | Hardening and launch: CSP/HSTS, rate limits, Turnstile, Dockerfiles, staging and production deploys, backups, 404/500 pages                                                 |

### v2 — Full scheduling (Phases 9–12)

| Phase | Delivers                                                                                                                                  |
| ----- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| 9     | Real-time Google sync (watch channels, incremental sync), global scheduling rules, holidays and vacations, owner day/week/month calendar  |
| 10    | Custom notification templates, browser Web Push, agenda and summary emails, owner booking actions, email admin and deliverability tooling |
| 11    | Single-use links, one-off meetings, polls, share-availability snippets                                                                    |
| 12    | Group events with seats, approvals, embeds (inline, popup, badge), QR codes and Open Graph images                                         |

### v3 — Power and polish (Phases 13–15)

| Phase | Delivers                                                                                                                                               |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 13    | Co-hosts, collective and round-robin events, routing forms, recurring bookings, waitlist                                                               |
| 14    | Workflows, outgoing webhooks, API keys and `/api/v1/ext`, cookie-free analytics                                                                        |
| 15    | Branding and custom domain, English and Hindi, WCAG 2.2 AA pass, data export/import, TOTP 2FA, audit log, performance budgets, DR runbook, status page |

## Non-goals

- Native mobile or desktop apps, and PWA install (no manifest, no install prompt; the Phase 10 service worker is push-only).
- Integrations other than Google (no Outlook/Microsoft 365, Zoom, CalDAV, payments, CRM connectors). `.ics` files are the interoperability layer.
- Third-party email APIs (no SendGrid, Postmark, SES, Mailgun). All mail goes through the app's own engine.
- Multi-tenant SaaS: there is one owner per instance; co-hosts (v3) are invited collaborators, not separate tenants.

## Success metrics

| Metric               | Target                                                                                             | How it is checked                                                                            |
| -------------------- | -------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Double-bookings      | Zero                                                                                               | Exclusion constraint; Phase 6 test: 50 parallel booking requests produce exactly one booking |
| Slot API latency     | Cached response under 30 ms (Phase 4); engine under 50 ms for 60 days; p95 under 300 ms under load | Phase 4 benchmark; Phase 15 k6 load tests                                                    |
| Email deliverability | SPF and DKIM pass at Gmail and Outlook; forced hard bounce suppressed within a minute              | Phase 7 exit check; Phase 10 delivery timeline and alerts (bounce rate over 5%)              |
| Setup time           | Fresh clone to running stack in under 5 minutes by following the README                            | Phase 1 exit check (timed)                                                                   |
| Real-time sync (v2)  | New Google event hidden from the booking page within 10 seconds                                    | Phase 9 exit check                                                                           |
| Quality gates (v3)   | Coverage 80% overall, 95% scheduling, 90% email engine; Lighthouse mobile 90+; WCAG 2.2 AA         | Phase 15 CI gates                                                                            |
| Recoverability (v3)  | Recovery point under 1 h, recovery time under 4 h                                                  | Phase 15 full restore from the runbook                                                       |
