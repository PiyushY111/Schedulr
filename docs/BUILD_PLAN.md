# Build plan — 15 phases, setup to production

Each phase below matches the phase of the same number in the Release Plan tab and lists what to build in the data layer, the API and background jobs, and the web app, plus the tests and the check that closes the phase. Build in order; each phase assumes the ones before it are done.

## Tech stack

| Layer | Choice | Why |
|---|---|---|
| Language and repo | TypeScript (strict), pnpm workspaces + Turborepo | One language, shared types, fast cached builds |
| Web | React + Vite, React Router, TanStack Query, React Hook Form, Tailwind, shadcn/ui | Fast dev loop, accessible components |
| API | Node.js + Express, Zod, Pino logs | Familiar stack; one validation schema shared with the web app |
| Data | PostgreSQL + Prisma (raw SQL migrations where needed) | Transactions and exclusion constraints stop double-booking |
| Jobs and cache | Redis + BullMQ | Reminders, sync, email delivery, retries, rate limits, sessions |
| Dates | Luxon, wrapped in one time module | DST-safe time zone math |
| Email | Own engine: React Email templates, own SMTP delivery with DKIM, inbound bounce listener | No third-party email API |
| Calendar | Google Calendar API + Google Meet | The only integration in scope |
| Testing | Vitest, Supertest, Testcontainers, Playwright, k6 | Unit → integration → E2E → load |
| Delivery | Docker, GitHub Actions | Same image in every environment |

## Folder structure

```
scheduler/
├── client/
│   ├── web/                          # React SPA: owner dashboard + public booking pages
│   │   └── src/
│   │       ├── app/                  # providers, router, layouts, error boundaries
│   │       ├── routes/               # auth/, owner/, public/
│   │       ├── features/             # one slice per feature: api/, components/, hooks/, schemas/
│   │       ├── components/           # app-level shared components
│   │       ├── lib/                  # api client, query client, i18n, date helpers
│   │       └── main.tsx
│   ├── embed/                        # embed script, v2 (under 10 KB)
│   └── ui/                           # design system components + tokens
├── server/
│   ├── api/                          # Express REST API
│   │   └── src/
│   │       ├── app.ts                # app factory (testable, no listen)
│   │       ├── server.ts             # bootstrap + graceful shutdown
│   │       ├── middleware/           # auth, csrf, rate-limit, validate, error, request-id
│   │       ├── modules/<feature>/    # routes, controller, service, repository, schemas, events, __tests__
│   │       ├── webhooks-in/          # Google Calendar push callbacks
│   │       └── lib/                  # logger, errors, crypto, signed tokens
│   ├── worker/                       # BullMQ: queues/, processors/, schedulers/
│   ├── mailer/                       # own email engine runtime: outbound/, inbound/, dkim/, throttle/
│   ├── db/                           # prisma schema, migrations, sql/, seed
│   ├── cache/                        # Redis cache helpers
│   ├── scheduling/                   # pure slot engine, rules, time module (zero I/O)
│   ├── email-engine/                 # send API, state machine, suppression, bounce parsing
│   ├── email-templates/              # React Email templates + preview server
│   └── integrations/                 # google-calendar/, google-meet/, ical/
├── shared/
│   ├── shared/                       # zod schemas, types, env loader, error codes
│   ├── testing/                      # factories, fixtures, testcontainers helpers
│   └── config/                       # eslint, tsconfig, prettier, vitest presets
├── e2e/                              # Playwright tests
├── load/                             # k6 scripts
├── infra/
│   ├── docker/                       # multi-stage Dockerfile per app
│   ├── compose/                      # dev, test, prod-like compose files
│   ├── deploy/                       # staging + production configs
│   └── scripts/                      # backup, restore, migrate, seed
├── docs/                             # BUILD_PLAN.md, RELEASE_PLAN.md, adr/, architecture/, runbooks/, api/
├── .github/workflows/                # ci.yml, deploy.yml, codeql.yml
├── CLAUDE.md
├── .env.example
├── turbo.json
└── pnpm-workspace.yaml
```

Structure rules: controllers stay thin, services hold logic, and repositories are the only Prisma callers. Apps depend on packages, never the reverse, and server/scheduling has no I/O (enforced by dependency-cruiser in CI). Env is read only through shared/shared.

## Data model

Each model is added in the phase that first needs it, never all up front.

| Model | Purpose | Key fields | Phase |
|---|---|---|---|
| User | Owner (later co-hosts) | email, passwordHash, username, name, bio, avatarUrl, timeZone, locale, weekStart, timeFormat, role | 2 |
| Session, VerificationToken | Logins, email/reset tokens | userId, expiresAt; tokenHash, purpose, usedAt | 2 |
| EventType | A bookable meeting kind | slug, title, description, durations[], defaultDuration, kind, visibility, color, locations JSON, position, active | 3 |
| EventTypeSettings | Per-event rules | buffers, minNoticeMin, window, slotStepMin, daily/weeklyLimit, scheduleId, allowGuests, maxGuests, redirectUrl, timeZoneMode, reschedule policy | 3 |
| Schedule, AvailabilityRule | Weekly availability | name, timeZone, isDefault; weekday, startMinute, endMinute | 3 |
| DateOverride | Exceptions per date | scheduleId, date, unavailable, ranges JSON, source | 3 |
| CalendarConnection, Calendar | Google accounts and calendars | encryptedTokens, status; externalId, checkConflicts, isDestination, syncToken, watch fields | 5 |
| BusyBlock | Cached Google busy time | calendarId, externalEventId, startUtc, endUtc, transparency, isAllDay | 5 |
| Question, Answer | Custom booking questions | type, label, options[], required, position; bookingId, questionId, value | 6 |
| Booking, Attendee | Meetings and people | eventTypeId, hostId, startUtc, endUtc, status, location, meetingUrl, externalEventId, idempotencyKey, emailIssue; name, email, isGuest, noShow | 6 |
| BookingToken | Invitee manage links | bookingId, purpose, tokenHash, expiresAt | 6 |
| EmailMessage, EmailEvent | Every email and its timeline | to, subject, category, templateKey, status, attempts, nextAttemptAt, bookingId; type, detail | 7 |
| Suppression, EmailDomain | Blocked addresses, sending domains | email, reason, category; domain, dkimSelector, encryptedDkimKey, check results | 7 |
| ScheduledJob | Mirror of queued reminders | bookingId, jobId, type, runAt | 7 |
| FeatureFlag | Safe rollouts | key, enabled | 8 |
| GlobalRule, VacationPeriod | Cross-event rules, time off | type, config JSON, active; start, end, message | 9 |
| NotificationTemplate, PushSubscription | Custom emails, browser push | trigger, subject, body, eventTypeId?; endpoint, keys | 10 |
| SingleUseLink, Poll, PollOption, PollVote | Special links and polls | tokenHash, windows, usedAt; title, deadline; startUtc; choice | 11 |
| HostAssignment, BookingHost | Multi-host | priority, weight, lastAssignedAt; bookingId, userId | 13 |
| RoutingForm, RoutingRule, RecurringSeries, WaitlistEntry | Routing, recurring, waitlist | fields, conditions, target; rrule, count; position, claim token | 13 |
| Workflow, WorkflowStep, WorkflowRun, WebhookEndpoint, WebhookDelivery, ApiKey, PageView | Automation and developer platform | trigger, actions, runs; url, secret, deliveries; key hash, scopes; funnel step | 14 |
| AuditLog | Every change | actor, action, entity, diff JSON | 15 |

Non-negotiables: all times are timestamptz in UTC with IANA zones stored separately; a PostgreSQL exclusion constraint on active bookings per host makes overlaps impossible; OAuth tokens and DKIM keys are encrypted with AES-256-GCM.

## v1 — Core booking

### Phase 1 — Foundation

Goal: a running, tested, deployable skeleton before any feature code.

**Docs and design**
- docs/product-brief.md, docs/architecture/user-flows.md (Mermaid flows), screens.md, design-tokens.md.
- ADRs: Postgres over Mongo, UTC storage, Turborepo monorepo, own email engine, web-only, Google-only integrations.
- Save the Release Plan and Build plan tabs as docs/RELEASE_PLAN.md and docs/BUILD_PLAN.md.

**Repo and tooling**
- pnpm + Turborepo with the folder structure above; shared strict tsconfig, ESLint, Prettier, Vitest presets.
- Husky, lint-staged, commitlint; .nvmrc (Node 22); dependency-cruiser boundary rules.

**Infrastructure**
- docker-compose.dev.yml: Postgres 16, Redis 7, Mailpit, MinIO; Zod-validated env in shared/shared.
- Prisma baseline with seed script and raw-SQL migration folder; Testcontainers helper in shared/testing.

**API, web, jobs, CI**
- Express app factory, graceful shutdown, helmet, CORS allow-list, request IDs, Pino, typed AppError family, Zod validate() middleware, /health and /ready, /api/v1 prefix.
- React app with /auth, /app, and /:username route trees, TanStack Query client, typed API client, Tailwind tokens, shadcn/ui, light/dark theme, responsive owner layout.
- BullMQ queues (email, reminders, calendar-sync, maintenance) with backoff, dead-letter records, repeatable jobs, and Bull Board.
- GitHub Actions CI: lint, typecheck, test, build with Postgres and Redis services.

Tests: env parsing, error handler shape, health checks, a retrying job.

Done when: a fresh clone runs the stack from the README in under 5 minutes and CI blocks a failing PR.

### Phase 2 — Owner account and profile

Goal: only you can reach the dashboard, and your public identity exists.

Data: User profile fields, Session, VerificationToken.

**API**
- Signup allowed only when no owner exists; login, logout, me; argon2id hashing.
- Redis sessions in HTTP-only, Secure, SameSite=Lax cookies; double-submit CSRF.
- Email verification and password reset with hashed, single-use, expiring tokens, sent through a MailerPort (dev Nodemailer → Mailpit until Phase 7).
- Google sign-in (identity scopes only); login rate limit and lockout; sessions list and "log out other devices."
- Profile and preferences update; username rules (3–30 chars, reserved words) with a live check; avatar upload via presigned URL to S3-compatible storage, resized to WebP; change email (re-verify) and change password.

Web: login, signup, verify, forgot and reset pages; /app route guard; Settings pages for Profile, Preferences, Security; placeholder /:username.

Tests: every auth flow including lockout, CSRF rejection, expired tokens; username and avatar validation.

Done when: anonymous calls to owner APIs return 401 and your profile shows on /yourname.

### Phase 3 — Event types and availability

Goal: describe what can be booked and when you are free.

Data: EventType, EventTypeSettings, Schedule, AvailabilityRule, DateOverride.

**API**
- Event types: list, create, update, duplicate, soft-delete, toggle, reorder in one transaction; unique slug per owner.
- Settings with cross-field Zod rules: multiple durations with a default, buffers, minimum notice, booking window (rolling, range, indefinite), slot step, daily/weekly limits, guests and max guests, https-only redirect, time zone mode (invitee or fixed zone), reschedule/cancel notice and max reschedules.
- Schedules: CRUD, one default per owner (partial unique index), transactional replace of weekly rules, no overlapping ranges; seed Mon–Fri 09:00–17:00.
- Date overrides: bulk create for multi-date selection, unavailable or custom ranges.

Web: event list with copy-link and drag reorder; tabbed event editor (Details, Scheduling, Limits, Invitee options); weekly schedule editor with copy-to-all and week preview; override calendar.

Tests: slug collisions, settings validation matrix, overlap rejection, transactional replace.

Done when: every event and availability setting round-trips exactly and invalid combinations show clear errors.

### Phase 4 — Slot engine and time zones

Goal: a pure, heavily tested engine that turns rules into bookable slots.

**Time module (server/scheduling/src/time)**
- Convert local wall-time ranges to UTC for any IANA zone, handling spring-forward gaps, fall-back repeats, and 24:00 ends.
- Zone list with offsets for pickers, zone validation, browser zone detection; lint rule banning raw date construction elsewhere.

**Slot engine (server/scheduling/src/engine)**
- Stages as pure functions: expand working hours → apply overrides → subtract busy time padded by buffers → apply notice and window → chop into step-aligned slots → apply limits.
- Interval helpers (merge, subtract, intersect) reused later for collective events.

API: GET /api/v1/public/:username/:eventSlug/slots?from&to&tz&duration grouped by invitee date; 45-day max range; Redis cache versioned per owner with invalidateAvailability(ownerId); per-IP rate limit. Owner availability preview page.

Tests: DST tables for Kolkata, New York, London, Sydney; fast-check properties (no overlaps, inside working hours, limits respected); 95%+ coverage; benchmark under 50 ms for 60 days.

Done when: slots are correct in any zone including DST weeks, and cached responses return in under 30 ms.

### Phase 5 — Google Calendar and Google Meet

Goal: slots respect your real calendars, and bookings land on them with a Meet link.

Data: CalendarConnection, Calendar, BusyBlock; locations JSON on EventType.

**Integrations (server/integrations)**
- CalendarProvider and ConferencingProvider interfaces with Google implementations.
- OAuth with offline access, incremental scopes, state + PKCE in Redis; refresh tokens encrypted with AES-256-GCM (key-version prefix); NEEDS_RECONNECT on invalid_grant.

**Jobs and API**
- Full 90-day busy import per conflict-checking calendar (paged, recurring events expanded), scheduled refresh every 10 minutes, "Refresh now" endpoint, FreeBusy fallback when stale; toggles to ignore free, all-day, and declined events.
- CalendarWriter creating, updating, and cancelling events via the calendar-write queue, idempotent through a private bookingId property; setting for whether Google also emails attendees.
- Locations: in person, phone (either direction), custom link, Google Meet via conferenceData, ask invitee; resolveLocation() shared by pages, emails, and .ics.
- Dev CLI that pushes a fake booking through the writer.

Web: Integrations page (accounts, calendar toggles, destination picker, status and reconnect) and a location editor in the event editor.

Tests: OAuth callback and token refresh with mocked Google, event mapping fixtures (all-day, free, cancelled, recurring), idempotent writes, Meet creation.

Done when: a Google event blocks its slot after refresh, and the dev CLI booking appears in Google with a working Meet link.

### Phase 6 — Booking flow

Goal: anyone can book, reschedule, and cancel with you safely.

Data: Question, Answer, Booking, Attendee, BookingToken; btree_gist exclusion constraint on active bookings per host; unique idempotency key.

**API**
- Public profile endpoint (public fields, active public events, vacation-free for now).
- buildBookingSchema() in shared/shared generating one Zod schema from the event's questions for web and API.
- POST /public/bookings: re-check slot, limits, and notice in a transaction; exclusion violation → 409 SLOT_TAKEN with the next three slots; Idempotency-Key replay; 5-minute Redis soft hold hides a slot from other sessions.
- booking.created domain event → calendar write, Meet link, confirmation emails via MailerPort, cache invalidation.
- RFC 5545 .ics builder (stable UID, SEQUENCE bumps, REQUEST/CANCEL) and token-protected download.
- Manage tokens (hashed); atomic reschedule in one transaction; cancel with reason; notice and max-reschedule policies.
- Owner bookings: cursor pagination, status tabs, filters, search, detail with history, cancel with reason, private notes.

Web: profile page; booking page with month calendar, slot list, zone switcher, 12/24h, duration picker, prefill and deep links, full keyboard support; question builder and dynamic booking form; confirmation page with add-to-calendar buttons; invitee manage page; owner bookings list and detail drawer.

Tests: 50 parallel booking requests → exactly one booking; idempotency; atomic reschedule under concurrency; .ics validated by a parser; Playwright happy path.

Done when: double-booking is impossible, reschedules never lose or duplicate a slot, and the .ics imports cleanly into Google, Outlook, and Apple Calendar.

### Phase 7 — Own email engine and reminders

Goal: every email is sent by your own engine, delivered to real inboxes, and tracked.

Data: EmailMessage, EmailEvent, Suppression, EmailDomain, ScheduledJob; emailIssue on Booking.

**Engine (server/email-engine, server/mailer)**
- sendEmail({ template, to, data, category, bookingId?, dedupeKey? }) stores the message and enqueues it; state machine writes an event on every transition.
- React Email templates with a typed registry: confirmation (invitee, owner), rescheduled, cancelled, reminder, verify email, reset password; HTML + plain text, under 100 KB, recipient-zone times.
- MIME with Message-ID, List-Unsubscribe (+ one-click POST) on reminders, .ics as text/calendar; DKIM signing with your keys.
- Direct-to-MX delivery (MX lookup, STARTTLS, pooled connections) with relay mode for dev; 4xx retried up to 72 h, 5xx bounced; per-domain throttles and a warm-up cap; Redis lock prevents duplicate sends.
- VERP return path and inbound SMTP listener for the bounce subdomain; DSN and ARF parsing; suppression list checked before every send; emailIssue flagged on bookings.
- Replace the Phase 2 MailerPort dev adapter.

Reminders: per-event offsets (default 24 h and 1 h) for invitee and owner; deterministic job IDs; moved on reschedule, removed on cancel; recovery job restores missing reminders after restarts.

Setup: SPF, DKIM, and DMARC records documented and verified in docs/runbooks/email-domain.md.

Tests: fake SMTP server returning 250/421/450/550, DKIM verification, DSN and ARF fixtures, reminder recovery after flushing Redis.

Done when: emails reach Gmail and Outlook with SPF and DKIM passing, and a forced hard bounce is suppressed within a minute.

### Phase 8 — v1 hardening and production launch

> **Schedule:** done last, after Phases 9–15, together with all deployment. The security controls (nonce CSP, rate limits, bot protection, owner re-auth) are already built; test hardening, images, environments, the deploy pipeline, feature flags, backups and launch wait until the end.

Goal: v1 live on your domain, secure and recoverable.

Security: nonce-based CSP, HSTS, frame rules, Redis rate limits on every public route, Turnstile and honeypot on the booking form, owner re-auth for sensitive settings.

Tests: fill coverage gaps in scheduling, booking, and email; Playwright E2E for book → reschedule → cancel across two zones and a mobile viewport.

**Infrastructure**
- Multi-stage, non-root Dockerfiles for api, worker, mailer, and web; prod-like compose stack.
- Staging and production: managed Postgres and Redis, static web hosting, and a VPS for server/mailer with outbound port 25, static IP, and matching PTR.
- Cloudflare DNS for app, API, and mail subdomains; Google OAuth production app and verification.

Delivery: deploy.yml building images once per commit, gated migrations, staging smoke tests, manual approval to production, one-click rollback; DB-backed feature flags.

Recovery: encrypted daily backups with retention, guarded restore script, restore tested into staging.

Launch: privacy policy, terms, 404/500 pages, docs/launch/v1-checklist.md.

Done when: v1 is live on your domain and real people have booked you through it.

## v2 — Full scheduling

### Phase 9 — Real-time sync and scheduling rules

Goal: instant calendar sync and rules that protect your time.

Data: watch-channel fields on Calendar, GlobalRule, VacationPeriod, needsAttention on Booking.

**API and jobs**
- Google events.watch channels → POST /api/v1/webhooks-in/google/calendar: verify channel ID and token, reply fast, enqueue a coalesced incremental sync.
- Incremental sync with syncToken; on 410 run a full resync; renew channels 24 h before expiry; nightly reconciliation; flag bookings whose Google event was moved or deleted.
- Global rules (Zod discriminated config): max meetings per day and week, max meeting hours per day, meeting-free weekdays, focus blocks (bookable only via secret events and single-use links), minimum gap; added as the final slot-engine stage and re-checked at booking time.
- Holiday import by country and year (idempotent, yearly job) and vacation periods that hide all slots.
- GET /api/v1/calendar?from&to merging bookings and Google busy blocks.

Web: Scheduling rules page, holiday import dialog, vacation card; day/week/month owner calendar, click empty time to block it or book someone, today widget with Join button, quick toggles (pause all, block tomorrow, block rest of today).

Tests: webhook verification, coalescing, 410 recovery, channel renewal with fake timers, each rule type.

Done when: a new Google event disappears from the booking page within 10 seconds, and the owner week view matches Google Calendar.

### Phase 10 — Complete notifications and email tooling

Goal: your own wording everywhere, instant alerts, and full visibility into email delivery.

Data: NotificationTemplate, PushSubscription.

**Communications**
- Custom templates: logic-free {{variable}} rendering with a per-trigger whitelist and HTML escaping; event → global → default resolution; live preview and reset.
- Post-meeting follow-up email with a feedback link.
- Browser Web Push (VAPID) with a push-only service worker (no manifest, no install prompt) for new, changed, and cancelled bookings; cleanup of expired subscriptions.
- Daily agenda email at your chosen time and a weekly summary; notification preferences page.

Owner actions: request reschedule (sends a fresh link), mark no-show, edit location, resend confirmation, CSV export of filtered bookings.

**Email admin and deliverability**
- Message log with search, per-message timeline, raw headers; resend, test send, remove from suppression; daily stats and alerts (bounce rate over 5%, deferred backlog, blocklist hit, DKIM failure).
- Optional open/click tracking (off by default, signed redirects) and body retention job.
- DKIM key rotation, DNS record generator and live checker (SPF, DKIM, DMARC, MTA-STS, TLS-RPT), PTR/HELO check, daily blocklist checks, DMARC aggregate report ingestion, warm-up schedule; Email domain settings page.

Tests: template escaping and resolution, push subscription lifecycle, agenda scheduling across zones, DMARC XML fixtures, DNS checker with mocked DNS.

Done when: every email for a booking shows its delivery timeline, and a new booking triggers a browser push within seconds.

### Phase 11 — Special links and polls

Goal: precise links for specific people and a way to agree on group times.

Data: SingleUseLink, Poll, PollOption, PollVote.

**API**
- Single-use links from any event: optional date range and expiry, consumed inside the booking transaction, revocable; public /l/:token.
- One-off meetings: custom title, duration, location, and hand-picked windows intersected with real availability.
- Polls: 3–10 options picked from real free slots, optional tentative holds that block those slots until the deadline, public voting (yes / if-needed / no) with edit links, finalize into a real booking that releases other holds and emails every voter, deadline reminders and auto-close.
- Share-availability snippet: 3–5 signed one-click /q/:token links, optional 24 h holds, taken-slot fallback.

Web: links manager (active, used, expired, revoked), one-off meeting dialog, poll builder and results grid, public poll page, quick-share dialog copying email-safe HTML and plain text.

Tests: atomic link consumption under concurrency, hold release on finalize, snippet link signing.

Done when: a used link can't be reused, and finalizing a poll creates a normal booking with emails for everyone.

### Phase 12 — Group events, approvals and embeds

Goal: group sessions, screened requests, and booking on any website; then ship v2.

Group events: GROUP kind with seat limit and private attendee lists; one session booking with many attendees; seats enforced with row locks; seats-left in the slots API; per-attendee cancel and reschedule.

Approvals: PENDING bookings hold the slot; invitee "request received" email; owner email with signed one-click approve/decline plus push; auto-expiry after N hours; Pending tab with bulk actions.

Embeds: client/embed (under 10 KB) with inline, popup, and floating badge; ?embed=1 mode with theme and prefill; origin-checked postMessage for resize and booking completed; framing allowed only on booking pages; QR codes and generated Open Graph images per event; Share & embed panel.

Tests: 20 parallel joins on a 5-seat slot, approval side effects and expiry, embed bundle size budget in CI.

Done when: seat limits hold under load, approvals work from email, the embed works on a plain HTML page, and v2 is deployed to production.

## v3 — Power and polish

### Phase 13 — Multi-host, routing and recurring

Goal: schedule with other people, route invitees, and support repeating meetings.

Data: User role CO_HOST, HostAssignment, BookingHost (exclusion constraint moves here), RoutingForm, RoutingRule, RoutingSubmission, RecurringSeries, WaitlistEntry.

**API and jobs**
- Co-host invites by signed email link; co-hosts connect their own Google calendars and manage their own availability, with no access to owner settings.
- Collective events: slots are the intersection of all hosts' availability; bookings must satisfy every host's constraint.
- Round robin: a slot is open if any host is free; assign in-transaction by priority, then weight, then least recently booked; owner reassignment.
- Routing forms: first matching rule wins (equals, not equals, contains, in list, is empty) with a required fallback; targets are an event type (answers prefill the booking form), an external URL, or a message; submission stats.
- Recurring bookings: weekly or biweekly series up to a max count, every occurrence conflict-checked, all-or-nothing creation, cancel one or all, .ics with RRULE and EXDATE.
- Waitlist: join a full slot or day; on cancellation the first person gets a 30-minute claim link, then the next.

Web: co-host invite flow, host selection in the event editor, routing form and rule builder with a test panel, recurring options on the booking page, waitlist join and claim pages.

Tests: intersection correctness, round-robin fairness over 100 simulated bookings, concurrent round-robin bookings, rule evaluation matrix, series atomicity, waitlist ordering and claim expiry.

Done when: round robin stays within 10% of weights with no host double-booked, and a 6-week series books only if all 6 dates are free.

### Phase 14 — Automation and developer platform

Goal: automate follow-up work, integrate with other tools, and measure how booking performs.

Data: Workflow, WorkflowStep, WorkflowRun, WebhookEndpoint, WebhookDelivery, ApiKey, PageView and daily stats tables.

**API and jobs**
- Workflows: triggers (created, rescheduled, cancelled, no-show, before start, after end), JSON conditions on booking and answers, actions (send email, call webhook, notify owner); time-based triggers use delayed jobs that move with reschedules.
- Outgoing webhooks: versioned payloads for booking and poll events, HMAC-SHA256 signatures with timestamps, 10 s timeout, backoff up to 24 h, auto-disable after 20 failures, SSRF guard blocking private and metadata IPs.
- API keys: shown once, stored hashed, scoped (bookings, slots, links, event types), revocable, rate-limited; /api/v1/ext endpoints reusing existing services; OpenAPI 3.1 generated from Zod.
- Analytics: cookie-free funnel tracking (profile → event → slot → form → booked) with a daily-salted session hash, nightly aggregation, metrics API.

Web: workflow builder with run history and test run, webhooks page with delivery log and redeliver, API keys page, API docs, Analytics page (bookings over time, busiest-hours heatmap, meeting hours, funnel, cancel/reschedule/no-show rates, CSV export).

Tests: every trigger and action, signature verification, SSRF blocklist, scope enforcement, funnel reconciliation against seeded bookings.

Done when: a UI-built workflow fires on time, a curl script books a slot using only an API key, and funnel numbers match real bookings.

### Phase 15 — Polish, security and scale

Goal: finish the product and harden it for long-term use; ship v3.

**Product polish**
- Branding (color with contrast check, logo, favicon, hide footer) across pages, embeds, and emails; custom domain with verification and HTTPS.
- English and Hindi for public pages and invitee emails, with locale detection and a switcher.
- WCAG 2.2 AA pass with axe checks in E2E; mobile-browser polish at 360 px; command palette and keyboard shortcuts; optimistic updates, retries, unsaved-changes guard.
- Data controls: full export (JSON + CSV zip), import into a fresh instance, Calendly CSV import, invitee export/delete, retention settings.

Security: TOTP 2FA with recovery codes, audit log with viewer, encryption key rotation command, CodeQL and dependency scanning in CI, OWASP review in docs/security/review.md.

Scale and quality: query analysis and index migrations, bundle budgets, Lighthouse CI (mobile 90+), k6 load tests (p95 under 300 ms), coverage gates (80% overall, 95% scheduling, 90% email engine).

Operations: public status page, disaster recovery runbook (recovery point under 1 h, recovery time under 4 h) tested by a full restore, SEO basics (sitemap, robots, canonical URLs), maintenance runbook, architecture overview diagram.

Done when: v3 is live, every test and budget passes in CI, and a full restore succeeds using only the runbook.
