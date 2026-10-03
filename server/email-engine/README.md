# @scheduler/email-engine

The Phase 7 email engine (logic only; delivery runs in `server/mailer`).

- `sendEmail()` (`createSendEmail`): validate → dedupe → suppression check → render → store
  `EmailMessage` + `QUEUED` event → enqueue `email-delivery/deliver`. The row is the outbox: a
  failed enqueue is picked up by the sweeper.
- State machine (`transition`, `TRANSITIONS`): compare-and-set status changes, one `EmailEvent` each.
- Suppression rules, outbox sweeper, VERP, unsubscribe tokens, MIME builder (`mime/`), DSN/ARF
  parsing and bounce application (`bounce/`).
- Entry points: `.` (engine API + Phase 2 `MailerPort` and its engine adapter), `./store` (the
  Prisma `EmailStore`, wired only by composition roots — Phase 7 D2), `./unsubscribe` (token
  helpers without the template renderer, for the API).
