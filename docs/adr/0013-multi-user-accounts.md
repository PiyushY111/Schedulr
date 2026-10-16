# 0013. Multi-user accounts with an operator admin

- Status: Accepted
- Date: 2026-10-16

## Context

Phase 2 built a single-owner scheduler. The `users_single_owner` index allowed one OWNER, sign-up
showed only while no owner existed (decision D-single-owner), and Google sign-in never created a
second account. The owner now wants a Calendly-like product: anyone can create an account and
share a booking page.

Two things were global in the single-owner design and stop being safe with many accounts. The
first is the Email section (message log, stats, suppressions, sending domain, DMARC, alerts). It
covers every account's mail. The second is Bull Board and the delivery alerts. Every owner route
also has to be tenant-safe: one account must never read or change another's data.

## Decision

We will allow any number of accounts:

- The migration `20261016120000_multi_user` drops `users_single_owner` and adds `users.is_admin`.
  Owners that exist at migration time get `is_admin = true`.
- **Sign-up** is open by default (`SIGNUP_MODE=open|closed`). It is rate-limited per IP. It is
  bot-checked with the booking form's guard (honeypot, signed form time, Turnstile), scoped to
  sign-up (`SIGNUP_BOT_SCOPE`) so tokens never cross between booking pages and sign-up. Google
  sign-up obeys `SIGNUP_MODE` and never links an existing email (`email_exists`).
- **Public pages** (profile, event, slots, bookings) answer 404 until the account's email is
  verified, so a throwaway sign-up can't host a phishing page under our domain.
- **Admin** is a verified address listed in `ADMIN_EMAILS`, or the `is_admin` flag. Admin is never
  "the first sign-up": on a fresh deploy a stranger could sign up first and take over. The API
  (`lib/admin.ts`) and the worker (`mail/operators.repository.ts`) share this rule.
- **Admin-only:** `/email/*`, `/email/domains/*`, Bull Board (`middleware/require-admin.ts`) and
  delivery alerts. Other accounts see each booking's email status, without a link to the log.
- **Tenancy** is proven by `src/__tests__/tenancy.test.ts`. Account B calls every owner route with
  A's IDs and gets 404. `admin-guard.test.ts` walks the route table.
- **Account deletion:** `POST /me/delete-account` needs a recent sign-in and the username typed
  again. Upcoming bookings must be cancelled first, so invitees hear about it through the normal
  flow (409 `ACCOUNT_HAS_UPCOMING_BOOKINGS`). Google grants are revoked and every session is
  signed out. Then everything the account owns is deleted. Bookings go explicitly, because their
  foreign keys are RESTRICT on purpose.
- `/` is a landing page with "Create an account" and "Sign in".

## Alternatives considered

- **First sign-up becomes admin:** this is simple, but it lets a stranger take over a fresh
  deploy. Rejected.
- **Invite-only sign-up:** this is safer, but not what the owner wants. `SIGNUP_MODE=closed`
  covers emergencies.
- **Soft-delete accounts:** this keeps data nobody may use, and it conflicts with the privacy
  page's promise. Rejected; email-log rows only lose their booking link (`SET NULL`) and age out
  with retention.

## Consequences

- Positive: the product is multi-user, and global operations data stays with the operator.
- Negative: one Resend account (100 emails a day on the free tier) is shared by every account. A few busy
  accounts can use up the day's quota, and all mail then waits until the next day. Watch it
  before inviting many users, and upgrade or switch provider when needed.
- Negative: Google Calendar scopes for other people's accounts need Google's OAuth verification.
  Until then the consent screen shows an "unverified app" warning, and Google caps the app at
  100 users.
- Follow-ups: per-account email quotas, and admin tooling to suspend an abusive account.
