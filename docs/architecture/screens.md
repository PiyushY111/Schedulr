# Screens

Every route in the web app (`apps/web/src/app/router.tsx`). Owner pages need a signed-in
account; admin pages need an admin account. Flows that connect these screens are in
[user-flows.md](user-flows.md); visual tokens are in [design-tokens.md](design-tokens.md).

## Public

| Route                                 | Screen                                                               |
| ------------------------------------- | -------------------------------------------------------------------- |
| `/`                                   | Landing page with "Create an account" and "Sign in"                  |
| `/:username`                          | Host profile: name, bio, avatar, public event types, vacation notice |
| `/:username/:event`                   | Booking page: month calendar, times, time zone, duration             |
| `/:username/:event/book`              | Booking form: details, questions, guests, bot check                  |
| `/booking/:uid/confirmed`             | Confirmation with add-to-calendar buttons                            |
| `/manage/:token`                      | Invitee reschedule or cancel                                         |
| `/l/:token`, `/l/:token/book`         | Single-use link and its booking form                                 |
| `/p/:token`, `/p/:token/v/:editToken` | Group poll: vote, or edit a vote                                     |
| `/q/:token`                           | One time from a shared-availability email                            |
| `/f/:token`                           | Post-meeting feedback                                                |
| `/unsubscribe/:token`                 | Stop reminder emails                                                 |
| `/privacy`, `/terms`                  | Legal pages                                                          |

## Sign-in

| Route          | Screen                                               |
| -------------- | ---------------------------------------------------- |
| `/auth/login`  | Email and password, Google sign-in, link to sign-up  |
| `/auth/signup` | Create an account (hidden when `SIGNUP_MODE=closed`) |
| `/auth/verify` | Email verification result                            |
| `/auth/forgot` | Request a password reset                             |
| `/auth/reset`  | Set a new password                                   |

## Owner (`/app`)

| Route                                                            | Screen                                                                                                       |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `/app`                                                           | Dashboard: today's meetings, quick toggles, stats                                                            |
| `/app/calendar`                                                  | Day, week and month calendar; click empty time to block it or book                                           |
| `/app/bookings`                                                  | Bookings by status, filters, detail drawer with actions and emails                                           |
| `/app/event-types`, `/app/event-types/:id`                       | Event list and the tabbed event editor                                                                       |
| `/app/availability`, `/app/availability/:scheduleId`, `/preview` | Weekly schedules, date overrides, vacations, live preview                                                    |
| `/app/links`, `/app/polls/:id`                                   | Single-use links, one-off meetings, polls and their results                                                  |
| `/app/integrations`                                              | Google Calendar accounts, calendars, destination calendar                                                    |
| `/app/settings/*`                                                | Profile, preferences, security (sessions, delete account), scheduling rules, notifications and email wording |
| `/app/email/*` (admin)                                           | Delivery overview, message log, suppressions, sending domain                                                 |

Every screen has loading, empty and error states. Unknown routes show the 404 page; crashes show
an error page with the request ID and "Try again".
