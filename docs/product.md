# Product overview

Schedulr lets people book time with you without the back-and-forth. Anyone can create an
account, set the hours they are free, and share a booking page at `schedulr.piyushydv.com/<username>`.
Invitees pick a time in their own time zone; the meeting lands in the host's calendar with
confirmation and reminder emails for everyone.

## Who uses it

| User     | Who                                    | What they need                                                                                 |
| -------- | -------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Host     | Anyone who signs up                    | A booking page, event types, availability, Google Calendar sync, emails that arrive            |
| Invitee  | Anyone with a booking link; no account | Fast booking in their own time zone, a clear confirmation, reschedule or cancel from the email |
| Operator | Whoever runs the deployment            | Delivery logs, sending-domain health, queue dashboard, alerts (admin-only)                     |

## Features

**Booking**

- Public profile and booking pages: month calendar, time list, time-zone switcher, 12/24-hour
  clock, duration choice, custom questions, guests, keyboard and mobile support.
- Event types with buffers, minimum notice, booking windows, daily and weekly limits, and
  per-event schedules.
- Weekly availability, date overrides, vacations, holiday import and global scheduling rules.
- Reschedule and cancel from the confirmation email, within the host's notice rules.
- Single-use links, one-off meetings, group-time polls and "share a few times" email snippets.
- `.ics` invites that import into Google, Outlook and Apple Calendar.

**For hosts**

- Dashboard with today's meetings, a day/week/month calendar, and a bookings list with filters.
- Google Calendar: busy times block slots, bookings are written to the calendar, Google Meet links
  are created automatically.
- Confirmation, reminder, follow-up and digest emails, with custom wording per event; browser push
  notifications.
- Account settings: profile, avatar, preferences, password and Google sign-in, active sessions,
  account deletion.

**Platform**

- Own email engine: templates, DKIM signing, retries, bounce handling, suppression lists and a
  per-message delivery timeline.
- Double-bookings are impossible: the database refuses overlapping bookings for a host.
- Bot protection (Cloudflare Turnstile, honeypot, timing checks) and rate limits on every public
  endpoint.

## Non-goals

- Native mobile or desktop apps; the web app is responsive instead.
- Calendar integrations other than Google. `.ics` files are the interoperability layer.
- Payments or CRM connectors.

## Quality targets

| Target               | Goal                                                               |
| -------------------- | ------------------------------------------------------------------ |
| Double-bookings      | Zero, enforced by a PostgreSQL exclusion constraint and race tests |
| Time zones           | Correct across DST changes; all times stored in UTC                |
| Slot lookups         | Cached responses under 30 ms                                       |
| Email deliverability | SPF and DKIM pass at Gmail and Outlook                             |
| Test coverage        | 80% or more for the API, worker, jobs and shared packages          |
