# Security

How Schedulr protects accounts, data and the public endpoints. Report a vulnerability to the
operator's contact email (shown on `/privacy`).

## Accounts and sessions

- Passwords are hashed with argon2id (OWASP parameters; production refuses weaker memory settings).
  Login failures count towards a per-email lockout.
- Sessions live in Redis and PostgreSQL; the cookie is `__Host-` prefixed, `HttpOnly`, `Secure`,
  `SameSite=Lax`, with idle and absolute expiry. Every state-changing request needs a CSRF token.
- Sensitive changes (password, email, sessions, Google linking, account deletion) need a sign-in
  within the last few minutes; the web app asks for the password again when it is older.
- Google sign-in never links to an existing account automatically.

## Sign-up and admin

- Anyone can sign up (`SIGNUP_MODE=open`); `closed` stops new accounts. Sign-up is rate-limited per
  IP and bot-checked (honeypot, signed form time, Cloudflare Turnstile).
- A booking page is public only after the account's email is verified.
- Admin rights come from a verified address in `ADMIN_EMAILS` or the database flag, never from
  being the first account ([ADR-0013](adr/0013-multi-user-accounts.md)). Admin-only: the Email
  section, Bull Board and delivery alerts.

## Tenancy

- Every owner route is scoped to the signed-in account. `apps/api/src/__tests__/tenancy.test.ts`
  calls each route as a second account with the first account's IDs and expects 404, and
  `admin-guard.test.ts` checks every admin route is guarded.
- Account deletion removes everything the account owns, revokes its Google grants and signs out
  every session. Upcoming bookings must be cancelled first so invitees are told.

## Secrets and tokens

- Google OAuth tokens and DKIM private keys are encrypted with AES-256-GCM
  (`TOKEN_ENCRYPTION_KEYS`; rotation in [runbooks/key-rotation.md](runbooks/key-rotation.md)).
- Manage, single-use and poll links use 256-bit random tokens stored only as SHA-256 hashes.
  Shared-availability links are HMAC-signed and verified in constant time.
- Tokens never reach logs: request logs drop query strings and mask token path segments, and
  logged objects redact token, password and OAuth fields.
- Secrets live only in the host's environment settings, never in the repository.

## Public endpoints

- Every anonymous route has its own rate limit; a test fails if a new one is added without it.
  Limits fail closed when Redis is down.
- Bookings, sign-up and poll votes pass the bot guard. Unknown and wrong tokens all get the same
  answer, so nothing can be enumerated.
- `GET` on link, poll and snippet pages never books, votes or consumes anything, so email scanners
  that open links are harmless.

## Browser

- Strict Content-Security-Policy, HSTS, `X-Content-Type-Options: nosniff`, frame denial and
  `Referrer-Policy` (`no-referrer` from the API, `strict-origin-when-cross-origin` from the web
  app) so token URLs never leak to other sites.
- CSP violation reports are collected at `/api/v1/csp-reports`.

## Concurrency

Bookings and slot holds for a host are serialized by one advisory lock, and the database refuses
overlapping bookings ([ADR-0012](adr/0012-advisory-lock-for-holds-and-bookings.md)). Race tests,
run 20 times in CI, cover parallel bookings, single-use links, poll finalization and holds.

## Open items

- The shared-availability snippet email still needs a manual rendering check in Gmail web,
  Outlook web and Outlook desktop.
