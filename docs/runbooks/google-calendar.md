# Google Calendar and Meet (Phase 5)

The owner connects one or more Google accounts from **Integrations**. Busy events block slots, and
bookings are written to one destination calendar, with a Google Meet link when the event type's
location is Google Meet.

## 1. Google Cloud project (once)

1. In the same project as Google sign-in (`docs/runbooks/google-oauth.md`), enable the
   **Google Calendar API**.
2. OAuth consent screen: keep it in **Testing** and add the owner's Google account as a test user
   (the calendar scopes are sensitive; publishing needs Google verification, Phase 8).
3. Add these scopes to the consent screen:
   - `openid`, `email`
   - `https://www.googleapis.com/auth/calendar.calendarlist.readonly`
   - `https://www.googleapis.com/auth/calendar.events`
   - `https://www.googleapis.com/auth/calendar.freebusy`
4. On the existing OAuth client, add the **second** redirect URI
   `http://localhost:3100/api/v1/integrations/google/callback` (https in production).

## 2. Environment

```bash
GOOGLE_CLIENT_ID=…            # shared with Google sign-in; the worker needs it too (token refresh)
GOOGLE_CLIENT_SECRET=…
GOOGLE_OAUTH_REDIRECT_URI=http://localhost:3100/api/v1/integrations/google/callback
CALENDAR_PROVIDER=google      # or `fake` (below)
TOKEN_ENCRYPTION_KEYS=…       # docs/runbooks/key-rotation.md
```

Busy-time tuning (defaults): `BUSY_IMPORT_DAYS=90`, `BUSY_REFRESH_INTERVAL_MIN=10`,
`BUSY_STALE_AFTER_MIN=20`, `BUSY_IMPORT_MAX_EVENTS=10000`.

## 3. Without a Google account: `CALENDAR_PROVIDER=fake`

Development and E2E only (production refuses it). "Connect" returns straight to the callback, the
calendar is `owner@fake.test`, and Meet links are `https://meet.fake/<id>`. Seed and inspect busy
events (owner session + CSRF):

- `POST /api/v1/dev/fake-calendar/events` `{ "events": [{ "id": "e1", "start": "2026-10-06T10:00:00Z", "end": "2026-10-06T11:00:00Z" }] }`
- `GET /api/v1/dev/fake-calendar/events`
- `POST /api/v1/dev/fake-calendar/reset`

Seeded events count after the next import ("Refresh now").

## 4. How it works

| Piece                                                                           | Where                                                     |
| ------------------------------------------------------------------------------- | --------------------------------------------------------- |
| Connect / callback / disconnect (PKCE, single-use state, scope check)           | `apps/api/src/modules/integrations/oauth.service.ts`      |
| Tokens: AES-256-GCM, bound to row and field (AAD), refreshed under a Redis lock | `packages/integrations/src/google-oauth/token-manager.ts` |
| Calendar list sync, 90-day import, 10-minute refresh                            | `apps/worker/src/processors/calendar-sync/`               |
| Busy time for slots (toggles at query time, FreeBusy when stale)                | `apps/api/src/modules/availability/busy-source.ts`        |
| Writing bookings (idempotent event id, Meet, invites off by default)            | `apps/worker/src/processors/calendar-write/`              |
| Sync strategy and Phase 9 plan                                                  | `docs/adr/0010-google-calendar-sync-strategy.md`          |

## 5. Manual checks with a real account

1. Connect → the calendars are listed; the primary one blocks time and receives bookings.
2. Create a busy Google event tomorrow 10:00 → **Refresh now** → the 10:00 slot disappears from
   `GET /api/v1/public/<username>/<event>/slots`.
3. `pnpm --filter @scheduler/worker dev:fake-booking --start "<tomorrow>T11:00" --tz <zone> --meet`
   (worker running) → the event appears in the destination calendar; the worker logs the Meet link
   (`ensure-meet-link`). `--reschedule <id> --start …` moves it; `--cancel <id>` removes it.
4. Revoke access at myaccount.google.com → the next refresh marks the account **Needs
   reconnecting** → Reconnect restores it.
5. `grep -E 'ya29\.|1//' <dev log>` finds nothing (tokens are redacted from logs).

## 6. Troubleshooting

| Symptom                                    | Likely cause                                                                                       |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| Callback → `?error=missing_scopes`         | A permission was unticked on Google's consent screen. Connect again and allow all.                 |
| Callback → `?error=exchange_failed`        | Redirect URI mismatch, or no refresh token (revoke the app at myaccount.google.com, then connect). |
| "Needs reconnecting"                       | The refresh token was revoked or expired (`invalid_grant`). Reconnect.                             |
| Calendar shows "Too many events to import" | Over `BUSY_IMPORT_MAX_EVENTS` in 90 days; raise it or stop checking that calendar.                 |
| Busy time lags                             | Imports run every 10 minutes; "Refresh now" imports at once (2 per minute).                        |
