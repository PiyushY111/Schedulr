# @scheduler/db

Prisma schema, migrations, sql/, seed. Built in Phase 1 M6.

## Rollback notes

### Phase 11 (`20261014120000_special_links_polls`, `…120001_special_links_constraints`)

Additive only: new enums, tables, nullable `bookings` columns (`single_use_link_id`, `poll_id`,
`share_snippet_id`), checks and indexes, plus the `ONE_OFF` / `HIDDEN` enum values. Phase 10 code
ignores all of it, so an app rollback needs no schema change. One behavioural difference: the
live-slug index `event_types_owner_slug_active` is recreated to skip `HIDDEN` rows. Older code
never writes hidden rows, so the narrower index changes nothing for it. The two files are split
because Postgres cannot use an enum value in the transaction that adds it.

### Phase 10 (`20261013120000_notifications_email_tooling`, `…120001_notifications_constraints`)

Expand–contract: both migrations only add (enum values, tables, nullable or defaulted columns,
indexes, checks). The old `email_domains.dkim_selector` / `encrypted_dkim_key` / `dkim_public_key`
columns stay and the mailer keeps signing from them, so rolling the app back to Phase 9 code needs
no schema change. Postgres cannot drop enum values; the added values are simply unused by older
code. The old DKIM columns are dropped in a follow-up migration only after the Phase 10 exit check
(DKIM rotation done once on staging).
