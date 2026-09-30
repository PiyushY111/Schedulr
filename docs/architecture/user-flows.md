# User flows

The six core flows, as Mermaid diagrams (GitHub renders them inline). Each step names the phase from [BUILD_PLAN.md](../BUILD_PLAN.md) that builds it. Screens referenced here are listed in [screens.md](./screens.md).

Status today (Phase 1): only the background-job flow (6) exists in code. Flows 1–5 are the target behaviour for later phases.

## 1. Owner first-run

Signup is only possible while the instance has no owner (Phase 2). The rest of first-run spans Phases 2, 3 and 5.

```mermaid
flowchart TD
    start(["Visit instance URL"]) --> root["/ redirects to /app"]
    root --> guard{"Signed in?"}
    guard -- "yes" --> dash["Dashboard"]
    guard -- "no" --> login["/auth/login"]
    login --> hasOwner{"Owner exists?"}
    hasOwner -- "yes" --> signin["Sign in with password or Google"]
    signin --> dash
    hasOwner -- "no" --> signup["/auth/signup - create owner account"]
    signup --> verify["Verify email via link - Mailpit in dev"]
    verify --> profile["Settings - Profile: username, name, avatar, time zone"]
    profile --> google["Integrations - connect Google Calendar - Phase 5"]
    google --> event["Create first event type - Phase 3"]
    event --> ready(["Public page live at /username"])
    signup -. "owner already exists" .-> blocked["Redirect to login: this site already has an owner"]
```

| Step                       | Phase | Notes                                                                           |
| -------------------------- | ----- | ------------------------------------------------------------------------------- |
| `/` redirect, `/app` guard | 1, 2  | Redirect exists today; the route guard (`/auth/login?next=`) arrives in Phase 2 |
| Signup, verify, login      | 2     | argon2id, Redis sessions, double-submit CSRF, lockout; dev emails go to Mailpit |
| Profile                    | 2     | Username 3–30 chars, reserved words rejected, live availability check           |
| Connect Google             | 5     | OAuth with offline access and PKCE; tokens encrypted with AES-256-GCM           |
| First event type           | 3     | Default schedule seeded Mon–Fri 09:00–17:00                                     |

## 2. Event setup

```mermaid
flowchart TD
    list["/app/event-types"] --> create["Create event: title, durations, slug"]
    create --> details["Details tab: description, color, visibility"]
    details --> sched["Scheduling tab: pick schedule, window, notice, slot step, buffers"]
    sched --> limits["Limits tab: daily and weekly limits, reschedule and cancel policy"]
    limits --> invitee["Invitee options: guests, redirect URL, time zone mode"]
    invitee --> loc["Location: in person, phone, link, Google Meet - Phase 5"]
    loc --> questions["Booking questions - Phase 6"]
    questions --> avail{"Schedule fits?"}
    avail -- "no" --> editSched["Availability: weekly hours and date overrides"]
    editSched --> preview
    avail -- "yes" --> preview["Availability preview - Phase 4"]
    preview --> share(["Copy link /username/event-slug"])
```

- Phase 3 builds the list, editor tabs, schedules and overrides; invalid setting combinations are rejected by the same Zod schema on web and API.
- Phase 4 adds the owner preview page that runs the real slot engine.
- Phase 12 adds the Share & embed panel (embed code, QR code, Open Graph image) after "Copy link".

## 3. Invitee booking

Built in Phase 6 on top of the Phase 4 slot engine and Phase 5 calendar writer. Emails go through the MailerPort (dev adapter until Phase 7 replaces it with the own engine).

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
- Phase 8 adds Turnstile and a honeypot to the form, and rate limits on every public route.
- Owner confirmation email and reminders (default 24 h and 1 h before) are Phase 7.

## 4. Reschedule or cancel via manage link

Manage tokens are stored hashed (Phase 6). Reminder moves and removals are Phase 7.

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
- Phase 10 adds owner-initiated "request reschedule", which emails the invitee a fresh manage link.
- Phase 13 adds cancel-one or cancel-all for recurring series, and waitlist claim links when a slot frees up.

## 5. Email lifecycle

Every email is a stored `EmailMessage` whose status changes are written as `EmailEvent` rows (Phase 7). The main path is queued, sending, then sent; 4xx replies are deferred and retried for up to 72 h, 5xx replies bounce, and bounced or complained addresses are suppressed before any future send.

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

| Rule                                                                            | Source                                                   |
| ------------------------------------------------------------------------------- | -------------------------------------------------------- |
| Suppression checked before every send                                           | BUILD_PLAN Phase 7                                       |
| 4xx retried up to 72 h, 5xx bounced                                             | BUILD_PLAN Phase 7                                       |
| Redis lock prevents duplicate sends                                             | BUILD_PLAN Phase 7                                       |
| Retry spacing 5 min, 15 min, 30 min, 1 h, 2 h, 4 h, then every 8 h, ±10% jitter | Phase 7 implementation plan (M4); planned, not yet built |
| Bounces and complaints flag `Booking.emailIssue`                                | BUILD_PLAN Phase 7                                       |
| Forced hard bounce suppressed within a minute                                   | BUILD_PLAN Phase 7 exit check                            |

- SMTP retries are driven by the engine's own schedule (`nextAttemptAt`), not by the BullMQ attempt count in flow 6.
- Phase 10 adds the message log with per-message timeline, resend, and "remove from suppression".

## 6. Background jobs

This flow exists today. Shared contracts live in `server/jobs`; the runtime is `server/worker`.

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

| Setting                  | Value                                                                                          | Source                                     |
| ------------------------ | ---------------------------------------------------------------------------------------------- | ------------------------------------------ |
| Attempts                 | 5                                                                                              | `server/jobs/src/defaults.ts`              |
| Backoff                  | Exponential, base delay 1000 ms (BullMQ: base × 2^(attempt−1))                                 | `server/jobs/src/defaults.ts`              |
| Completed retention      | 1 day, max 1000 jobs                                                                           | `server/jobs/src/defaults.ts`              |
| Failed retention (Redis) | 7 days                                                                                         | `server/jobs/src/defaults.ts`              |
| Key prefix               | `scheduler`                                                                                    | `server/jobs/src/defaults.ts`              |
| Worker concurrency       | 5 (default)                                                                                    | `server/worker/src/worker-factory.ts`      |
| Dead-letter trigger      | Unrecoverable error, or `attemptsMade >= attempts`                                             | `server/worker/src/worker-factory.ts`      |
| Dead-letter storage      | `DeadLetterJob` upsert on (queue, jobId); DB write failure is logged, not rethrown             | `server/worker/src/dead-letter.ts`         |
| Repeatable jobs          | `maintenance:heartbeat` every 5 min; `maintenance:purge-dead-letters` daily 03:00 UTC, 30 days | `server/worker/src/schedulers/register.ts` |

- Queues today: `email`, `reminders`, `calendar-sync`, `calendar-write`, `maintenance` (`server/jobs/src/names.ts`). Only `maintenance` has job schemas in Phase 1; later phases add jobs to the others.
- Bull Board is mounted by the API at `/admin/queues`.
- Reminder jobs (Phase 7) use deterministic job IDs so they can be moved on reschedule and removed on cancel; a recovery job restores missing reminders after restarts.
