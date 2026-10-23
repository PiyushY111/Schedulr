# Runbook: deploying Phase 13 (co-hosts, multi-host, routing, recurring, waitlist)

Phase 13 M7. Phase 13 adds co-hosts, collective and round-robin events, routing forms, recurring
series and waitlists. The production release is part of v3 (Phase 15); this page is the deploy
and check sequence for it.

The Phase 13 plan assumed a staging environment and feature flags (`co_hosts`, `round_robin`,
`collective`, `routing_forms`, `recurring`, `waitlist`). This setup has neither (one instance,
see [v2-release.md](v2-release.md)), so Phase 13 is either deployed or rolled back. Each feature is
off until an owner turns it on for an event (event kind, recurring, waitlist), invites a co-host
or publishes a routing form, so a fresh deploy changes nothing for existing events.

## 1. Before the deploy (local)

```bash
pnpm lint && pnpm typecheck && pnpm depcruise && pnpm format:check
pnpm test                # one package at a time if only one container may run
pnpm infra:up            # Postgres, Redis, Mailpit for the E2E run
pnpm e2e                 # includes co-host, round-robin, routing-form, recurring, waitlist specs
```

Load check against a local copy only (it books real slots and sends email). With `pnpm dev`
running, make a round-robin event `pool` and a collective event `team-intro`, each with two hosts
(the E2E seed in `e2e/fixtures/seed-owner.ts` builds the same pair for owner `priya`):

```bash
k6 run -e BASE_URL=http://localhost:3100 -e USERNAME=<owner> \
  -e ROUND_ROBIN_SLUG=pool -e COLLECTIVE_SLUG=team-intro infra/load/round-robin-and-collective.k6.js
psql "$DATABASE_URL" -f infra/load/double-booked-hosts.sql   # must return 0 rows
psql "$DATABASE_URL" -f infra/load/assignment-shares.sql     # each share near its weight share
```

## 2. Backup

Run the **Backup** workflow and restore it into a scratch Neon branch, as in
[v2-release.md § 2](v2-release.md#2-backup).

## 3. Migrations

Fourteen migrations, applied in order by the compose `migrate` service before the apps start:

| Migration                                             | Notes                                                       |
| ----------------------------------------------------- | ----------------------------------------------------------- |
| `20261019200000_co_host_role`, `…200001_co_host_team` | `CO_HOST` role, `team_owner_id`, invites                    |
| `20261020090000` … `20261020090004`                   | `booking_hosts`: expand → backfill → constraint → drop old  |
| `20261020120000`, `…120001`                           | event kinds `COLLECTIVE` / `ROUND_ROBIN`, `host_assignment` |
| `20261020150000`, `…150001`                           | round-robin fields, `booking.reassigned` event              |
| `20261021090000_routing_forms`                        | forms, rules, submissions                                   |
| `20261022090000_recurring_series`                     | `recurring_series`, series columns on bookings              |
| `20261023090000_waitlist`                             | `waitlist_entries`, `WAITLIST` hold source                  |

The `booking_hosts` constraint step runs its own preflight and refuses to continue if any host
already has overlapping active bookings. It takes `ACCESS EXCLUSIVE` on `booking_hosts` briefly;
deploy in a quiet hour. Before the deploy, on the production database (read-only), confirm the
preflight would pass. The table does not exist yet, so check `bookings` the same way:

```sql
SELECT count(*) FROM bookings a JOIN bookings b
  ON a.host_id = b.host_id AND a.id < b.id
 AND tstzrange(a.start_utc, a.end_utc, '[)') && tstzrange(b.start_utc, b.end_utc, '[)')
WHERE a.status IN ('PENDING', 'CONFIRMED') AND b.status IN ('PENDING', 'CONFIRMED');   -- must be 0
```

The plan put the drop of `bookings_no_overlap_per_host` (the contract step) in a later deploy. It
ships in the same set because nothing was live when it was written. On a live database the drop
is still safe in one deploy: `booking_host_no_overlap` is added (and checked) one migration before.

## 4. Checks after the deploy

```bash
psql "$DATABASE_URL" -f packages/db/sql/verify-booking-host-parity.sql        # 0 rows
psql "$DATABASE_URL" -f packages/db/sql/preflight-booking-host-overlaps.sql   # 0 rows
```

Then by hand, with your own account and a second email address:

1. Settings → Team: invite the second address, accept, connect its Google Calendar, set hours. The
   co-host is sent to Availability when opening `/app/event-types`.
2. Make a round-robin event with both of you; book it four times. Bookings alternate.
3. Make a collective event; book it. Both calendars get the event.
4. Publish a routing form with one rule to an event; submit it; the booking page is prefilled and
   the form's stats show 1 booked.
5. Turn on recurring (weekly, up to 6) on an event; book 3 weeks; cancel one date from the manage
   link. Google shows the series without that date.
6. Turn on the waitlist on a one-on-one event; book a time, join its waitlist from another
   browser, cancel the booking. The waiter gets the claim email and can book within 30 minutes.

## 5. Watch for 24 hours

- Logs (`docker compose logs`): no `error` lines from `routing`, `waitlist`, `round-robin` or `series`;
  `routing.target_unavailable` warnings mean a rule points at a turned-off event.
- `SELECT count(*) FROM waitlist_entries WHERE status = 'OFFERED' AND offer_expires_at < now() - interval '10 minutes';`
  stays at 0 (the 5-minute sweep expires anything overdue).

## Rollback

The migrations stay applied (PostgreSQL cannot drop enum values). Earlier code ignores the new
tables, but its Prisma client fails on rows that use the new enum values: a `CO_HOST` user, an
event of kind `COLLECTIVE` or `ROUND_ROBIN`, or a `WAITLIST` hold.

- **Before anyone used them:** run the Deploy workflow with `ref` = the last good commit. Check first that
  `SELECT count(*) FROM users WHERE role = 'CO_HOST';` and
  `SELECT count(*) FROM event_types WHERE kind IN ('COLLECTIVE', 'ROUND_ROBIN');` are both 0.
- **After that:** fix forward.
