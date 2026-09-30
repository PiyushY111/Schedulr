# 0010: Google Calendar sync strategy

- **Status:** Proposed (pending the build-time check against a real calendar, below)
- **Date:** 2026-09-30

## Context

Phase 5 imports Google busy time so slots respect the owner's calendars. Phase 9 wants near-real
time updates (push notifications plus incremental sync). Google's incremental sync uses a
`syncToken`, which cannot be combined with `timeMin`/`timeMax`, and a token only works with the
same `singleEvents`/`showDeleted` parameters it was issued for.

## Decision

1. **Phase 5: windowed full import.** `full-import` pages through
   `events.list?singleEvents=true&showDeleted=true&timeMin&timeMax` from the start of yesterday (UTC)
   to 90 days ahead and replaces the calendar's busy blocks in that window in one transaction.
   It runs on connect, every 10 minutes (`calendar-sync:refresh-all`), on "Refresh now", and when a
   calendar starts blocking time. The single entry point is `importCalendarWindow()`
   (`server/worker/src/processors/calendar-sync/full-import.ts`).
2. **Stale fallback.** A calendar not imported in the last 20 minutes (or never) is asked through
   FreeBusy for the requested range (1.5 s timeout, cached 2 minutes); on failure the stored blocks
   are used. FreeBusy already ignores free events and cannot apply the "ignore declined" toggle.
3. **Toggles at query time** (`ignoreFree`, `ignoreAllDay`, `ignoreDeclined`): changing one never
   needs a re-import.
4. **Sync tokens are stored, not used.** If the last page returns `nextSyncToken` it is saved on
   the calendar; nothing in Phase 5 depends on it.
5. **Phase 9 default: fallback B.** Push notifications trigger a coalesced windowed re-import
   (this job), unless the check below shows a windowed `nextSyncToken` works for incremental calls,
   in which case Phase 9 uses it as-is.

## Build-time check (still to do)

With a real dev calendar: run a windowed `events.list` (the parameters above), take the returned
`nextSyncToken`, change an event, and call `events.list?syncToken=…&singleEvents=true&showDeleted=true`.
Record here whether it returns the change (→ tokens are usable) or `400`/`410` (→ fallback B).
Mark this ADR Accepted once recorded.

## Alternatives considered

- **Incremental sync from day one.** Rejected for Phase 5: it needs the watch-channel plumbing
  (Phase 9), and a token from an un-windowed pass would pull every event ever, expanded.
- **FreeBusy only, no import.** Rejected: an extra Google round-trip on every slots request, no
  control over free/all-day/declined events, and no data when Google is slow.
- **Un-windowed `singleEvents=false` pass (fallback A).** Needs local RRULE expansion (Phase 6
  library); kept as the fallback if B proves too slow for very busy calendars.

## Consequences

- Busy time can be up to 10 minutes old (20 before FreeBusy takes over); "Refresh now" closes the gap.
- A calendar with more than 10,000 instances in 90 days keeps its previous blocks and shows
  `too_many_events` until the limit (`BUSY_IMPORT_MAX_EVENTS`) is raised.
- The import is idempotent and replace-in-window, so Phase 9 can call it from webhooks freely.
