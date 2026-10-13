# @scheduler/db

Prisma schema, migrations, sql/, seed. Built in Phase 1 M6.

## Rollback notes

### Phase 10 (`20261013120000_notifications_email_tooling`, `…120001_notifications_constraints`)

Expand–contract: both migrations only add (enum values, tables, nullable or defaulted columns,
indexes, checks). The old `email_domains.dkim_selector` / `encrypted_dkim_key` / `dkim_public_key`
columns stay and the mailer keeps signing from them, so rolling the app back to Phase 9 code needs
no schema change. Postgres cannot drop enum values; the added values are simply unused by older
code. The old DKIM columns are dropped in a follow-up migration only after the Phase 10 exit check
(DKIM rotation done once on staging).
