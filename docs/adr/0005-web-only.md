# 0005. Web-only client (no native apps, no PWA install)

- Status: Accepted
- Date: 2026-09-29

## Context

The product has two audiences: the owner, who manages event types, availability, and bookings, and
invitees, who open a link and book. Invitees arrive from a shared URL or an embed and should never
need to install anything. The product brief lists native apps as a non-goal, and a solo-built,
self-hosted project must keep the number of clients small.

## Decision

- The only client is the React + Vite single-page app in `client/web`, serving both the owner
  dashboard (`/app`) and public booking pages (`/:username`), plus the lightweight embed script in
  `client/embed` (v2).
- The owner layout is responsive, so the same app works on phones.
- We will not ship native iOS or Android apps, and we will not make the web app installable as a PWA
  (no web app manifest or service worker for install or offline use).

## Alternatives considered

- **Native apps** (Swift/Kotlin or React Native): push notifications and store presence, but a
  second and third codebase, store review, and release cycles, for little invitee value.
- **Installable PWA**: cheap to add, but offline booking is meaningless (availability is live), and
  service-worker caching adds stale-asset and cache-invalidation bugs to test and support.
- **Server-rendered multi-page app**: good for public pages, but duplicates the React stack chosen for
  the dashboard.

## Consequences

- One UI codebase, one deploy, and one set of E2E tests (Playwright).
- No push notifications; owners are notified by email and, from Phase 14, outgoing webhooks.
- Mobile quality depends on responsive design and accessibility, which the screens and design-token
  docs must cover.
- Revisiting this later means a new ADR; nothing in the backend assumes a web-only client beyond
  cookie-based Redis sessions (Phase 2).
