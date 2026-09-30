# Screens

Screen inventory for the web app (`client/web`), grouped by route tree. Each screen lists the phase from [BUILD_PLAN.md](../BUILD_PLAN.md) that builds it, its key states, and mobile notes. Flows that connect these screens are in [user-flows.md](./user-flows.md); visual tokens are in [design-tokens.md](./design-tokens.md).

Path sources:

- **Exists** — defined in `client/web/src/app/router.tsx` today.
- **Planned** — path taken from the phase's implementation plan; may still change.
- **TBD** — BUILD_PLAN names the screen but no path is fixed yet.

## Route tree today (Phase 1)

```text
/                      RootLayout (skip link, Toaster)        errorElement: RouteError
├── (index)            Navigate -> /app
├── auth               AuthLayout                             errorElement: RouteError
│   ├── login          Login   (disabled placeholder form)
│   └── signup         Signup  (disabled placeholder form)
├── app                OwnerLayout                            errorElement: RouteError
│   ├── (index)        Dashboard (live API health pill, placeholder stats)
│   └── settings       Settings  (disabled placeholder form)
├── :username          PublicLayout                           errorElement: RouteError
│   └── (index)        Profile (placeholder; reserved names -> NotFound)
└── *                  NotFound
```

Phase 1 has no auth guard: `/app` is reachable by anyone until Phase 2 adds `requireOwnerLoader`.

## Layouts

| Layout         | File                                           | Structure                                                                                                      | Mobile                                                                                                                             |
| -------------- | ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `RootLayout`   | `client/web/src/app/layouts/root-layout.tsx`   | Skip link to `#main`, `Toaster` bottom-right                                                                   | Same at all widths                                                                                                                 |
| `AuthLayout`   | `client/web/src/app/layouts/auth-layout.tsx`   | 64 px header (logo, theme toggle), centered card column `max-w-md` on `bg-muted/40`                            | Padding `p-4`, `sm:p-8`                                                                                                            |
| `OwnerLayout`  | `client/web/src/app/layouts/owner-layout.tsx`  | Fixed 256 px sidebar at `lg` (1024 px) and up; sticky blurred top header; content `max-w-7xl`                  | Below `lg`: sidebar hidden, menu button opens a left `Sheet` drawer that closes on navigation; padding `p-4` / `sm:p-6` / `lg:p-8` |
| `PublicLayout` | `client/web/src/app/layouts/public-layout.tsx` | 64 px header (logo, theme toggle), centered content `max-w-4xl` on `bg-muted/30`                               | Padding `p-4` / `sm:p-6` / `lg:p-8`                                                                                                |
| `RouteError`   | `client/web/src/app/route-error.tsx`           | Error card per route tree; shows HTTP status, API error `code` and `requestId` when the error is an `ApiError` | Full-height centered card                                                                                                          |

## State conventions

Every data-backed screen handles these states; the per-screen notes below list only what is specific.

| State       | Pattern                                                                                                                                                                      |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Loading     | `Skeleton` blocks shaped like the final content (TanStack Query `isLoading`); no layout shift when data arrives                                                              |
| Empty       | Short explanation plus the single primary action that fills the screen                                                                                                       |
| Error       | Inline message with retry for query failures; `RouteError` for render or loader failures; form errors mapped from API `details` paths to fields, first invalid field focused |
| Offline API | Dashboard shows the "API Offline" pill today; later screens show a toast and keep cached data                                                                                |

## `/auth` — authentication

| Screen                    | Path                        | Phase | Status                |
| ------------------------- | --------------------------- | ----- | --------------------- |
| Login                     | `/auth/login`               | 1 → 2 | Exists as placeholder |
| Signup (first owner only) | `/auth/signup`              | 1 → 2 | Exists as placeholder |
| Verify email              | TBD under `/auth`           | 2     | —                     |
| Forgot password           | TBD under `/auth`           | 2     | —                     |
| Reset password            | TBD under `/auth`           | 2     | —                     |
| Confirm email change      | `/auth/verify-email-change` | 2     | Planned               |
| Accept co-host invite     | `/auth/invite/:token`       | 13    | Planned               |
| Two-factor challenge step | Part of login               | 15    | —                     |

- **Login** — today: disabled inputs and "Sign In (Phase 2)". Phase 2: password and Google sign-in; states for invalid credentials, lockout after repeated failures, rate limit, OAuth errors (`?error=` query), and `?next=` return path limited to `/app` paths.
- **Signup** — today: disabled inputs. Phase 2: only when no owner exists; otherwise redirect to login with "This site already has an owner". Success state: "Check your inbox".
- **Verify / reset / email change** — token read from URL and then removed from history; states for expired, used and invalid tokens, each with a way to request a new link.
- **Accept invite (v3)** — invalid or expired invite state; co-host lands in a restricted `/app` with no owner settings.
- Mobile: single column card at `max-w-md`; inputs `h-9` today, raised to comfortable touch size in the Phase 15 360 px polish pass.

## `/app` — owner dashboard

| Screen                                                      | Path                              | Phase | Status                |
| ----------------------------------------------------------- | --------------------------------- | ----- | --------------------- |
| Dashboard                                                   | `/app`                            | 1     | Exists as placeholder |
| Settings: Profile, Preferences, Security                    | `/app/settings` (sub-nav)         | 1 → 2 | Exists as placeholder |
| Event types list                                            | `/app/event-types`                | 3     | Planned               |
| Event editor (Details, Scheduling, Limits, Invitee options) | `/app/event-types/:id?tab=`       | 3     | Planned               |
| Availability: weekly schedules and date overrides           | TBD (`routes/owner/availability`) | 3     | —                     |
| Availability preview                                        | `/app/availability/preview`       | 4     | Planned               |
| Integrations (Google accounts, calendars, destination)      | `/app/integrations`               | 5     | Planned               |
| Location editor                                             | Inside event editor               | 5     | —                     |
| Question builder                                            | Tab inside event editor           | 6     | Planned               |
| Bookings list and detail drawer                             | `/app/bookings?tab=&q=&booking=`  | 6     | Planned               |
| Scheduling rules, holiday import, vacations                 | `/app/settings/scheduling-rules`  | 9     | Planned               |
| Owner calendar (day, week, month)                           | `/app/calendar`                   | 9     | Planned               |
| Notification templates and preferences                      | TBD                               | 10    | —                     |
| Email admin: message log, timeline, suppressions, stats     | TBD                               | 10    | —                     |
| Email domain settings                                       | TBD                               | 10    | —                     |
| Links manager, one-off meeting dialog                       | TBD                               | 11    | —                     |
| Poll builder and results grid                               | TBD                               | 11    | —                     |
| Share & embed panel                                         | TBD                               | 12    | —                     |
| Team (co-hosts)                                             | `/app/settings/team`              | 13    | Planned               |
| Routing form and rule builder                               | TBD                               | 13    | —                     |
| Workflows, webhooks, API keys, API docs                     | TBD                               | 14    | —                     |
| Analytics                                                   | TBD                               | 14    | —                     |
| Branding, custom domain, data controls, 2FA, audit log      | TBD                               | 15    | —                     |

Per-screen notes:

- **Dashboard** — today: `GET /health` via TanStack Query; loading shows a skeleton pill, error shows "API Offline", success shows "API Connected"; stat cards are hard-coded. Phase 9 adds the today widget with a Join button and quick toggles (pause all, block tomorrow, block rest of today). Empty: "No bookings yet" with a link to create an event type.
- **Settings** — today: one disabled Profile card. Phase 2: Profile (avatar upload with progress and size errors, username live check with reason), Preferences (zone, locale, week start, 12/24 h), Security (change password/email, sessions list with "log out other devices"). Phase 8 adds owner re-auth before sensitive changes; Phase 15 adds 2FA.
- **Event types list** — empty: "Create your first event type". Copy-link falls back to a selectable input if the Clipboard API fails. Drag reorder must have a keyboard alternative.
- **Event editor** — tab kept in the URL; unsaved-changes dot per tab; server validation errors mapped to fields. Error: slug collision shown on the slug field.
- **Availability** — empty is not possible (default Mon–Fri 09:00–17:00 schedule is seeded). Overlap errors shown on the offending range.
- **Availability preview** — empty week state: "No slots — check schedule, notice and window settings".
- **Integrations** — empty: "Connect Google Calendar". Error: `NEEDS_RECONNECT` banner with Reconnect; stale sync shows "Last synced N min ago" and Refresh now.
- **Bookings** — tabs by status (Phase 12 adds Pending with bulk actions); empty per tab; cursor pagination with "Load more"; detail drawer is a `Sheet`. Phase 10 adds owner actions (request reschedule, no-show, edit location, resend, CSV export).
- **Owner calendar** — loading skeleton grid; Google busy blocks and bookings visually distinct; bookings flagged `needsAttention` highlighted.
- **Email admin (v2)** — empty log state before any send; alert banners for bounce rate over 5%, deferred backlog, blocklist hit, DKIM failure.
- **Analytics (v3)** — empty state until enough bookings exist; charts need a table alternative for accessibility.
- Mobile (all `/app` screens): below 1024 px navigation moves into the drawer; multi-column grids collapse (`sm:grid-cols-2 lg:grid-cols-3` on the dashboard today); the booking drawer becomes full width; the owner calendar defaults to day view on small screens; tables become stacked cards or scroll inside their container, never the page.

## `/:username` — public booking pages

| Screen                                                       | Path                               | Phase     | Status                |
| ------------------------------------------------------------ | ---------------------------------- | --------- | --------------------- |
| Public profile                                               | `/:username`                       | 1 → 2 → 6 | Exists as placeholder |
| Booking page: month calendar, slots, zone, 12/24 h, duration | `/:username/:eventSlug`            | 6         | Planned               |
| Booking form                                                 | `/:username/:eventSlug/book?slot=` | 6         | Planned               |
| Recurring options, waitlist join                             | On the booking page                | 13        | —                     |
| Routing form                                                 | `/:username/r/:formSlug`           | 13        | Planned               |
| Embedded booking (no app chrome)                             | `/embed/:username/:eventSlug`      | 12        | Planned               |

- **Profile** — today: shows `@username` and a static "Coming in Phase 3" event card; reserved usernames render `NotFound`. Phase 2 shows real name, bio and avatar; Phase 6 lists active public events. Empty: "No events available". Error: unknown username renders the 404 page. Phase 9: vacation message when a vacation period is active.
- **Booking page** — loading: skeleton calendar and slot column; empty day: "No times available" with next available date; empty range: "No availability in this period". Zone switcher defaults to the browser zone. Full keyboard support on the month grid (ARIA grid).
- **Booking form** — fields generated from event questions (same Zod schema as the API); error summary with `role="alert"`; 409 `SLOT_TAKEN` opens a dialog with the next three slots; Phase 8 adds Turnstile and a honeypot.
- **Embed (v2)** — same booking flow without header, footer or top-window navigation; theme and prefill from query params.
- Mobile: calendar and slot list stack vertically (calendar first, slots below the selected date); slot buttons full width; zone switcher uses a searchable full-screen combobox; Phase 8 E2E covers a mobile viewport and Phase 15 polishes at 360 px.

## Manage and token pages (top-level public paths)

| Screen                                         | Path                                       | Phase | Status     |
| ---------------------------------------------- | ------------------------------------------ | ----- | ---------- |
| Booking confirmation                           | `/booking/:uid/confirmed`                  | 6     | Planned    |
| Invitee manage (reschedule, cancel)            | `/booking/manage/:token` (+ `/reschedule`) | 6     | Planned    |
| Unsubscribe confirm                            | TBD                                        | 7     | —          |
| Privacy policy, terms                          | `/privacy`, `/terms`                       | 8     | Planned    |
| 404 and 500 pages                              | `*` (404 exists) / TBD                     | 1 → 8 | 404 exists |
| Feedback after meeting                         | `/f/:token`                                | 10    | Planned    |
| Single-use link                                | `/l/:token`                                | 11    | Planned    |
| Poll voting                                    | `/p/:token`                                | 11    | Planned    |
| Share-availability one-click slot              | `/q/:token`                                | 11    | Planned    |
| Approve or decline request (owner, from email) | `/a/:token`                                | 12    | Planned    |
| Waitlist claim                                 | `/w/:token`                                | 13    | Planned    |

- **Confirmation** — only fully rendered with data from the create response; a direct reload shows "Booking confirmed — check your email". Add-to-calendar: `.ics` download, Google and Outlook links.
- **Manage** — invalid or expired token: 404; policy-blocked actions disabled with the reason; after reschedule the new manage URL replaces the old one in history.
- **Token pages (v2/v3)** — each needs used, expired and revoked states (for example a consumed single-use link or a claim link past its 30-minute window).
- **404 / error** — the "Back to Dashboard" link (`BackToDashboard`) only renders under `/app` and `/auth`; on public and token pages there is no link to the owner area.
- Mobile: single column; primary action buttons full width.

## Reserved paths

`RESERVED_USERNAMES` (`shared/shared/src/constants/reserved-usernames.ts`) includes every planned top-level path (`auth`, `app`, `l`, `q`, `embed`, `booking`, `manage`, `unsubscribe`, `a`, `p`, `f`, `w`, `privacy`, `terms`, …), so no username can shadow a route. Add new top-level routes to it when they are planned.
