# User flows

The core flows as Mermaid diagrams (GitHub renders them inline). Screens referenced here are
listed in [screens.md](./screens.md).

## 1. Sign-up and first run

Anyone can sign up unless the operator sets `SIGNUP_MODE=closed`. The booking page goes live once
the account's email is verified.

```mermaid
flowchart TD
    start(["Visit /"]) --> guard{"Signed in?"}
    guard -- "yes" --> dash["Dashboard"]
    guard -- "no" --> landing["Landing page"]
    landing --> hasAccount{"Has an account?"}
    hasAccount -- "yes" --> signin["/auth/login - password or Google"]
    signin --> dash
    hasAccount -- "no" --> signup["/auth/signup - bot-checked"]
    signup --> verify["Verify email via link"]
    verify --> profile["Settings - Profile: username, name, avatar, time zone"]
    profile --> google["Integrations - connect Google Calendar"]
    google --> event["Create first event type"]
    event --> ready(["Public page live at /username"])
    signup -. "sign-up closed" .-> blocked["Redirect to login with a notice"]
```

| Step                   | Notes                                                                       |
| ---------------------- | --------------------------------------------------------------------------- |
| `/app` guard           | Anonymous visitors go to `/auth/login?next=` and come back after signing in |
| Sign-up, verify, login | argon2id, sessions, double-submit CSRF, lockout, bot check on sign-up       |
| Profile                | Username 3–30 chars, reserved words rejected, live availability check       |
| Connect Google         | OAuth with offline access and PKCE; tokens encrypted with AES-256-GCM       |
| First event type       | A default schedule is created: Mon–Fri 09:00–17:00                          |

## 2. Event setup

```mermaid
flowchart TD
    list["/app/event-types"] --> create["Create event: title, durations, slug"]
    create --> details["Details tab: description, color, visibility"]
    details --> sched["Scheduling tab: pick schedule, window, notice, slot step, buffers"]
    sched --> limits["Limits tab: daily and weekly limits, reschedule and cancel policy"]
    limits --> invitee["Invitee options: guests, redirect URL, time zone mode"]
    invitee --> loc["Location: in person, phone, link, Google Meet"]
    loc --> questions["Booking questions"]
    questions --> avail{"Schedule fits?"}
    avail -- "no" --> editSched["Availability: weekly hours and date overrides"]
    editSched --> preview
    avail -- "yes" --> preview["Availability preview"]
    preview --> share(["Copy link /username/event-slug"])
```

- Invalid setting combinations are rejected by the same Zod schema on the web and the API.
- The preview page runs the real slot engine, so it shows exactly what invitees will see.

## 3. Invitee booking

Built on the slot engine and the Google Calendar writer; emails go through the app's own email
engine.

```mermaid
sequenceDiagram
    actor I as Invitee
    participant W as Web
    participant A as API
    participant R as Redis
    participant P as Postgres
    participant Q as Worker queues
    participant G as Google Calendar

    I->>W: Open /username
    W->>A: GET public profile
    A-->>W: Profile and active public events
    I->>W: Choose event
    W->>A: GET slots with from, to, tz, duration
    A->>R: Read cached slots
    alt cache miss
        A->>P: Rules, overrides, bookings, busy blocks
        A->>R: Store versioned result
    end
    A-->>W: Slots grouped by invitee date
    I->>W: Pick date, zone and slot
    W->>A: Create 5 minute soft hold
    A->>R: Hold slot for this session
    I->>W: Fill booking form
    W->>A: POST public bookings with Idempotency-Key
    A->>P: Transaction - recheck slot, limits, notice
    alt exclusion constraint violated
        A-->>W: 409 SLOT_TAKEN with next three slots
        W-->>I: Slot taken dialog
    else booking stored
        A-->>W: 201 booking and manage token
        A->>Q: booking.created
        Q->>G: Create event with Meet link
        Q->>I: Confirmation email with ics
        A->>R: Invalidate availability cache
        W-->>I: Confirmation page with add to calendar
    end
```

- Retrying the same `Idempotency-Key` replays the original response instead of creating a second booking.
- The form passes the bot guard (Turnstile, honeypot, timing), and every public route is rate-limited.
- The host gets a confirmation email too; reminders go out 24 h and 1 h before by default.

## 4. Reschedule or cancel via manage link

Manage tokens are stored hashed. Reminders move with a reschedule and are removed on cancel.

```mermaid
flowchart TD
    email["Link in confirmation or reminder email"] --> manage["/booking/manage/token"]
    manage --> valid{"Token valid?"}
    valid -- "no" --> notfound["Not found page"]
    valid -- "yes" --> view["Booking details and policy flags"]
    view --> choice{"Action"}
    choice -- "reschedule" --> rpolicy{"Within notice and max reschedules?"}
    rpolicy -- "no" --> rblocked["Button disabled with reason"]
    rpolicy -- "yes" --> pick["Pick new slot - same calendar as booking page"]
    pick --> atomic["One transaction: release old slot, take new slot"]
    atomic --> taken{"New slot free?"}
    taken -- "no" --> pick
    taken -- "yes" --> rdone["New manage URL replaces old one"]
    rdone --> rside["Update Google event, ics with bumped SEQUENCE, move reminders, send emails"]
    choice -- "cancel" --> cpolicy{"Within cancel notice?"}
    cpolicy -- "no" --> cblocked["Button disabled with reason"]
    cpolicy -- "yes" --> reason["Confirm with optional reason"]
    reason --> cdone["Booking cancelled"]
    cdone --> cside["Cancel Google event, ics CANCEL, remove reminders, send emails"]
```

- A reschedule never loses or duplicates a slot: the old and new slots change in one transaction under the exclusion constraint.
- The host can send a "request reschedule" email, which gives the invitee a fresh link to pick a new time.

## 5. Email lifecycle

Every email is a stored `EmailMessage` whose status changes are written as `EmailEvent` rows. The main path is queued, sending, then sent; 4xx replies are deferred and retried for up to 72 h, 5xx replies bounce, and bounced or complained addresses are suppressed before any future send.

```mermaid
stateDiagram-v2
    [*] --> SUPPRESSED: address on suppression list
    [*] --> QUEUED: sendEmail stores message
    QUEUED --> SENDING: worker takes job and lock
    QUEUED --> CANCELLED: booking cancelled first
    SENDING --> SENT: remote MX replies 250
    SENDING --> DEFERRED: 4xx, timeout or throttle
    SENDING --> BOUNCED: 5xx reply
    SENDING --> FAILED: 72 h window over or null MX
    DEFERRED --> SENDING: retry due
    DEFERRED --> FAILED: 72 h window over
    SENT --> BOUNCED: async DSN via bounce listener
    SENT --> COMPLAINED: ARF spam report
    BOUNCED --> SUPPRESSED_ADDRESS: hard bounce
    COMPLAINED --> SUPPRESSED_ADDRESS: complaint
    SUPPRESSED_ADDRESS: Address added to Suppression list
    SENT --> [*]
    FAILED --> [*]
    CANCELLED --> [*]
    SUPPRESSED --> [*]
    SUPPRESSED_ADDRESS --> [*]
```

- Suppression is checked before every send.
- 4xx replies are retried for up to 72 h; 5xx replies bounce.
- A Redis lock prevents duplicate sends.
- Retry spacing: 5 min, 15 min, 30 min, 1 h, 2 h, 4 h, then every 8 h, with ±10% jitter.
- Bounces and complaints flag `Booking.emailIssue`, which shows on the host's booking.

- SMTP retries are driven by the engine's own schedule (`nextAttemptAt`), not by the BullMQ attempt count in flow 6.
- Admins see the message log with each message's timeline, resend, and "remove from suppression".

## 6. Background jobs

Shared contracts live in `packages/jobs`; the runtime is `apps/worker`.

```mermaid
flowchart TD
    producer["API or scheduler calls enqueue"] --> validate{"Payload matches Zod schema?"}
    validate -- "no" --> reject["JobPayloadError thrown to caller - nothing queued"]
    validate -- "yes" --> queue["BullMQ queue, prefix scheduler"]
    queue --> worker["Worker picks job - concurrency 5"]
    worker --> revalidate{"Payload still valid?"}
    revalidate -- "no" --> unrecoverable["UnrecoverableError - no retries"]
    revalidate -- "yes" --> run["Run processor"]
    run --> ok{"Succeeded?"}
    ok -- "yes" --> done["Completed - kept 1 day or last 1000"]
    ok -- "no" --> attempts{"attemptsMade below 5?"}
    attempts -- "yes" --> backoff["Retry with exponential backoff: 1 s, 2 s, 4 s, 8 s"]
    backoff --> worker
    attempts -- "no" --> dead["recordDeadLetter"]
    unrecoverable --> dead
    dead --> pg["Upsert DeadLetterJob row in Postgres, keyed by queue and jobId"]
    dead --> redisFail["Failed job kept in Redis for 7 days"]
    pg --> purge["Daily 03:00 UTC purge removes rows older than 30 days"]
```

| Setting                  | Value                                                                                          | Source                                   |
| ------------------------ | ---------------------------------------------------------------------------------------------- | ---------------------------------------- |
| Attempts                 | 5                                                                                              | `packages/jobs/src/defaults.ts`          |
| Backoff                  | Exponential, base delay 1000 ms (BullMQ: base × 2^(attempt−1))                                 | `packages/jobs/src/defaults.ts`          |
| Completed retention      | 1 day, max 1000 jobs                                                                           | `packages/jobs/src/defaults.ts`          |
| Failed retention (Redis) | 7 days                                                                                         | `packages/jobs/src/defaults.ts`          |
| Key prefix               | `scheduler`                                                                                    | `packages/jobs/src/defaults.ts`          |
| Worker concurrency       | 5 (default)                                                                                    | `apps/worker/src/worker-factory.ts`      |
| Dead-letter trigger      | Unrecoverable error, or `attemptsMade >= attempts`                                             | `apps/worker/src/worker-factory.ts`      |
| Dead-letter storage      | `DeadLetterJob` upsert on (queue, jobId); DB write failure is logged, not rethrown             | `apps/worker/src/dead-letter.ts`         |
| Repeatable jobs          | `maintenance:heartbeat` every 5 min; `maintenance:purge-dead-letters` daily 03:00 UTC, 30 days | `apps/worker/src/schedulers/register.ts` |

- Queues (`packages/jobs/src/names.ts`): `email`, `reminders`, `calendar-sync`, `calendar-write`, `maintenance`, `domain-events` (the booking outbox), `email-delivery` and `email-domain` (consumed by the mailer), and `notifications` (browser push).
- Bull Board is mounted by the API at `/admin/queues`.
- Reminder jobs use deterministic job IDs so they can be moved on reschedule and removed on cancel; a recovery job restores missing reminders after restarts.

## 7. Single-use links and one-off meetings

The link token is stored hashed for lookup and encrypted so the owner can copy it again. A one-off meeting is a single-use link over a hidden event type that carries its custom title, duration and location ([ADR-0011](../adr/0011-hidden-event-types-for-one-offs-and-polls.md)).

```mermaid
flowchart TD
    owner["Owner creates a link or a one-off"] --> url["/l/token"]
    url --> state{"Link state?"}
    state -- "used / expired / revoked" --> gone["410 page: ask for a new link"]
    state -- "active" --> slots["Event slots, limited to the link's dates or windows"]
    slots --> book["POST /public/bookings with the link token"]
    book --> tx["Booking transaction: consume the link atomically"]
    tx --> first{"First to consume it?"}
    first -- "no" --> used["410 LINK_USED"]
    first -- "yes" --> done["Normal booking: emails, calendar, reminders, manage link"]
```

- Reschedules go through the manage link and keep the link's dates or windows. Cancelling does not reopen the link.

## 8. Poll lifecycle

```mermaid
flowchart TD
    create["Owner creates a poll: 3-10 free times, deadline, optional holds"] --> holds{"Hold times?"}
    holds -- "yes" --> held["Durable holds hide the times until the deadline"]
    holds -- "no" --> open
    held --> open["/p/token open for votes"]
    open --> vote["Voter: Yes / If needed / No per time, name and email"]
    vote --> edit["Edit link emailed and shown; voter can change answers until it closes"]
    open --> deadline["Deadline: reminders before, auto-close at it"]
    open --> finalize["Owner picks a time and attendees"]
    deadline --> finalize
    finalize --> check{"Time still free?"}
    check -- "no" --> conflict["409: poll stays open, holds kept"]
    check -- "yes" --> booking["One booking via the normal booking service"]
    booking --> release["Holds released"]
    booking --> mails["Attendees get the invite; other voters get 'Time chosen'"]
```

- Finalize runs once: concurrent finalizes produce exactly one booking, the rest get 409 `POLL_FINALIZED`.

## 9. Shared-availability snippet

```mermaid
flowchart TD
    pick["Owner picks 3-5 free times, optional 24 h holds"] --> copy["Email-safe HTML + text copied to the clipboard"]
    copy --> paste["Owner pastes it into their own email"]
    paste --> click["Invitee clicks a time: /q/token (HMAC-signed)"]
    click --> verify{"Signature, expiry, snippet state"}
    verify -- "invalid" --> invalid["'This link is no longer valid' + event link"]
    verify -- "taken / past / used / revoked" --> fallback["Next free times of the event + 'See all times'"]
    verify -- "available" --> confirm["Prefilled confirm step"]
    confirm --> book["POST /public/bookings with the snippet token"]
    book --> result["Booking; its hold consumed, sibling holds released, snippet marked booked"]
```

- `GET /public/q/:token` is read-only, so mail scanners that open every link cannot book or consume a hold.
- Holds, polls and bookings share one per-host lock ([ADR-0012](../adr/0012-advisory-lock-for-holds-and-bookings.md)).

## 10. Co-hosts and multi-host booking

Data model, constraint and assignment rules: [multi-host.md](multi-host.md).

```mermaid
flowchart TD
    invite["Owner: Settings → Team → Send invite"] --> mail["Invite email: /auth/invite/token (hashed, expires)"]
    mail --> accept["Co-host sets name and password"]
    accept --> setup["Co-host connects Google Calendar, edits availability"]
    setup --> pool["Owner adds them on the event's Hosts tab"]
    pool --> kind{"Event kind"}
    kind -- "collective" --> all["Slots: times every host is free"]
    kind -- "round robin" --> any["Slots: times any host is free"]
    all --> book["POST /public/bookings"]
    any --> book
    book --> lock["Booking transaction under the hosts' locks"]
    lock --> pick{"Round robin?"}
    pick -- "yes" --> rr["Pick by priority → weight deficit → recency"]
    pick -- "no" --> rows
    rr --> rows["booking_hosts rows; per-host exclusion constraint"]
    rows --> clash{"Constraint refused a host?"}
    clash -- "round robin, < 3 retries" --> rr
    clash -- "otherwise" --> taken["409 SLOT_TAKEN with alternatives"]
    rows --> ok["Booked: every host gets the invite and a calendar event"]
```

- A co-host opening an owner page is redirected to `/app/availability`; owner API routes answer 403.

## 11. Routing form

API: [routing-forms.md](../api/routing-forms.md).

```mermaid
flowchart TD
    open["/:username/r/:formSlug"] --> answer["Visitor answers the fields (bot check)"]
    answer --> submit["POST /public/routing/:username/:formSlug"]
    submit --> rules["Rules in order: first match, else the fallback"]
    rules --> store["Submission stored with the matched rule"]
    store --> target{"Target"}
    target -- "event" --> live{"Event still bookable?"}
    live -- "no" --> fallback["Fallback target (logged)"]
    live -- "yes" --> link["Booking page, name/email/answers prefilled, ?rs=token"]
    target -- "external URL" --> ext["https page (+ UTM if set)"]
    target -- "message" --> msg["Message shown on the page"]
    link --> booked["Booking links the submission (same event, within 24 h)"]
    booked --> stats["Owner: stats per rule, CSV export"]
```

## 12. Waitlist

One-host events only (one-on-one and group).

```mermaid
flowchart TD
    full["A time (or a whole day) is full"] --> join["/:username/:event/waitlist: name and email"]
    join --> line["Entry WAITING at the next position; 'joined' email with a leave link"]
    line --> freed{"A cancel, decline, reschedule or seat move frees the time"}
    freed --> offerjob["waitlist-offer job (outbox fan-out)"]
    offerjob --> next{"Still free? Next WAITING entry"}
    next -- "none" --> idle["Nothing to do"]
    next -- "found" --> offer["OFFERED: 30-minute hold (one-on-one) or seat counted (group)"]
    offer --> claim["Email: /w/token with a countdown"]
    claim --> book["POST /public/bookings with waitlistToken"]
    book --> inwin{"Within 30 minutes and unclaimed?"}
    inwin -- "yes" --> booked["Booked; entry CLAIMED"]
    inwin -- "no" --> gone["410 OFFER_EXPIRED"]
    offer --> expire["waitlist-expire job at the deadline (sweep every 5 min as backstop)"]
    expire --> expired["EXPIRED; 'offer ended' email"] --> offerjob
```

- Opening `/w/:token` or the leave link changes nothing; only their buttons do.
- Leaving while holding an offer passes it to the next person.

## 13. Recurring series

```mermaid
flowchart TD
    pick["Booking page: pick the first time"] --> repeat["How often + number of meetings"]
    repeat --> preview["Preview: every date of the series"]
    preview --> submit["POST /public/bookings with recurrence"]
    submit --> tx["One transaction (15 s): every date checked and inserted"]
    tx --> free{"All dates free?"}
    free -- "no" --> conflict["409 SERIES_CONFLICT: the dates that clash; nothing booked"]
    free -- "yes" --> booked["Series + one booking per date"]
    booked --> mails["One email with a series .ics (RRULE, VTIMEZONE)"]
    booked --> google["One Google event with RRULE; EXDATE for cancelled dates"]
    booked --> manage["/manage/token lists the dates"]
    manage --> one["Cancel one date: EXDATE / cancelled override"]
    manage --> future["Cancel this and all future dates"]
```
