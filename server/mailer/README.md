# @scheduler/mailer

The only process that talks SMTP (Phase 7).

- Outbound (`outbound/`): consumes `email-delivery/deliver`; MX lookup, pooled sessions with
  opportunistic STARTTLS, reply classification, retries ≤ 72 h, per-provider throttles, warm-up
  cap, a Redis send lock, DKIM signing (`dkim/`) and VERP envelope senders. `MAIL_DELIVERY_MODE=relay`
  (dev/CI) hands everything to Mailpit instead.
- Inbound (`inbound/`): the bounce listener for `bounce.<domain>` (port 2525 in dev), accepting only
  VERP and feedback-loop addresses; reports are parsed in `email-delivery/inbound` jobs.

`pnpm --filter @scheduler/mailer dev` runs it; `mime:preview <messageId>` prints a signed message.
