# 0004. Own email engine instead of a third-party email API

- Status: Accepted
- Date: 2026-09-29

## Context

Email carries the product: confirmations, reschedules, cancellations, reminders, verification, and
password resets. The project is self-hosted, and the build plan chooses an "own engine: React Email
templates, own SMTP delivery with DKIM, inbound bounce listener" with "no third-party email API".
Success is measured by deliverability (SPF and DKIM pass) and by hard bounces being suppressed.

## Decision

We will build and run our own email engine:

- `packages/email-templates`: React Email templates with a typed registry, HTML plus plain text.
- `packages/email-engine`: `sendEmail()` API, message state machine, suppression list, bounce
  parsing.
- `apps/mailer`: the runtime (outbound, inbound, dkim, throttle), built in Phase 7. Outbound mail is
  DKIM-signed with our keys (stored encrypted with AES-256-GCM) and delivered direct to MX, with
  per-domain throttles, a warm-up cap, and retries for 4xx responses.
- A VERP return path and an inbound SMTP listener on the bounce subdomain parse DSN and ARF reports
  and feed the suppression list.
- Development uses Mailpit (`axllent/mailpit:v1.31`, SMTP on `127.0.0.1:1025`, UI on
  `127.0.0.1:8025`), configured by `SMTP_HOST` and `SMTP_PORT` in `.env.example`. Until Phase 7,
  auth emails go through a `MailerPort` dev adapter (Nodemailer to Mailpit).

## Alternatives considered

- **Hosted email API** (SES, Postmark, SendGrid, Resend): fast to adopt and handles reputation, but
  adds an external dependency and account to a self-hosted product and conflicts with the build
  plan.
- **SMTP relay through a mail provider**: simpler delivery, but still third-party; relay mode is kept
  for development only.
- **Self-hosted MTA** (Postfix): mature, but bounce handling, state tracking, and suppression would
  still need custom glue, plus a separate service to operate.

## Consequences

- Full control over templates, message state, bounces, and suppression, with no per-message fees.
- We own deliverability: SPF, DKIM, and DMARC records, IP reputation, warm-up, and throttling (see
  the Phase 7 runbook `docs/runbooks/email-domain.md`).
- Outbound port 25 and an inbound SMTP listener are required in production, which some hosts block.
- More code to test: a fake SMTP server (250/421/450/550), DKIM verification, DSN and ARF fixtures.
