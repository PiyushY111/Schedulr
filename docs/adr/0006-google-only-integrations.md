# 0006. Google-only calendar and conferencing integrations

- Status: Accepted
- Date: 2026-09-29

## Context

A scheduler must read the owner's busy time to avoid conflicts and write booked events back with a
meeting link. Each calendar provider (Google, Microsoft 365, iCloud CalDAV) and conferencing tool
(Meet, Zoom, Teams) has its own OAuth flow, sync model, push mechanism, and failure modes. The build
plan lists "Google Calendar API + Google Meet" as "the only integration in scope", and the product
brief lists non-Google integrations as a non-goal.

## Decision

- Integrate only Google Calendar (busy import, event writes, push notifications with incremental
  sync) and Google Meet (via `conferenceData` on the created event). The only other Google use is
  sign-in with identity scopes only (Phase 2).
- Code lives in `packages/integrations` behind `CalendarProvider` and `ConferencingProvider`
  interfaces (Phase 5), with Google as the only implementation.
- Other meeting locations are non-integrated: in person, phone, custom link, or ask the invitee.
- `.ics` files (RFC 5545) are attached to emails and downloadable, so invitees on any calendar can
  add bookings without an integration.

## Alternatives considered

- **Google plus Microsoft Graph plus CalDAV**: wider reach, but roughly triples OAuth, sync, and
  webhook work and the test fixtures behind them.
- **A unified calendar API vendor** (Nylas, Cronofy): one API for all providers, but a paid
  third-party dependency holding owner tokens, against the self-hosted goal.
- **Zoom or Teams conferencing**: extra OAuth apps and webhooks; the custom-link location covers users
  who already have a personal meeting URL.

## Consequences

- One provider's quirks to master (sync tokens, 410 full resync, channel renewal), done well.
- Owners without a Google account cannot sync busy time or auto-create Meet links.
- The provider interfaces keep the door open for another provider later, via a new ADR.
- Production requires a verified Google OAuth app.
