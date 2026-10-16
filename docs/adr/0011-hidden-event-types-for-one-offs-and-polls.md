# 0011. Hidden event types for one-off meetings and polls

- Status: Accepted
- Date: 2026-10-16

## Context

Phase 11 adds one-off meetings (a custom title, duration and location over hand-picked windows)
and polls (voters pick from fixed times; the owner finalizes one into a booking). Both must end in
an ordinary booking: calendar event, Meet link, confirmation emails, reminders, manage and `.ics`
links. `Booking` requires an `eventTypeId`, and every booking feature since Phase 6 (slot engine,
questions, buffers, notifications, locations) reads its settings from that event type.

## Decision

We will create one hidden event type per one-off meeting and per poll: `kind: ONE_OFF`,
`visibility: HIDDEN`, a random `hidden-<24 hex>` slug and the owner's default settings (or a base
event's, for one-offs). It carries the custom title, duration and location. The booking service
books against it unchanged.

Hidden event types are excluded everywhere an owner or invitee could find them:

- the event types list (`ListedVisibility` excludes `HIDDEN`) and the public profile
- slug lookups and the live-slug unique index, so a hidden slug never collides or resolves
- the public `/:username/:eventSlug` pages; they are reachable only through their link or poll

## Alternatives considered

- **Nullable `Booking.eventTypeId` plus inline settings on the booking**: every consumer since
  Phase 6 would branch on "has an event type or not", and settings would be duplicated per row.
- **A separate `OneOffMeeting` model with its own booking path**: a second booking flow to keep in
  step with the first, for concurrency, emails, calendar writes and reminders.
- **Reusing a SECRET event type**: secret events are still listed for the owner and bookable by
  slug, and they are meant to be long-lived; one-offs and polls are single-purpose.

## Consequences

- Positive: one booking path. Finalized polls and one-off bookings are indistinguishable from
  normal bookings, and every later booking feature applies to them automatically.
- Negative: event type rows grow by one per one-off or poll. Every query that lists event types
  must keep excluding `HIDDEN`; the route and public-profile tests guard this.
- Follow-ups: a cleanup job for hidden event types whose link expired and that have no bookings
  (not needed at personal-project scale).
