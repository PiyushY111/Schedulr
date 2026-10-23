# Runbook: releasing v2 (group events, approvals, embeds)

Phase 12 M6. v2 adds group sessions with seat limits, bookings that wait for the owner's approval,
and the embed script with its own framable site. Tick the results in
[v2-checklist.md](../launch/v2-checklist.md).

The plan written for Phase 12 assumed a staging environment and feature flags. This setup has
neither (one instance, see [production.md](../deployment/production.md)): there is no gradual
switch-on, so v2 is either deployed or rolled back. Test locally and in CI first.

If v1 is not live yet, v2 ships as part of the first launch: do steps 1–3 and 7, then follow
[launch-checklist.md](../deployment/launch-checklist.md) as usual, and add the embed site from
step 4 there.

## 1. Before the deploy (local, about 15 minutes)

```bash
pnpm lint && pnpm typecheck && pnpm depcruise && pnpm format:check
pnpm --filter @scheduler/embed build && pnpm --filter @scheduler/embed size   # ≤ 10 KB
pnpm test:races          # includes the 20 × "parallel joins on a 5-seat slot" repeats
pnpm e2e                 # Playwright: includes group-events, approvals and embed specs
```

Run each command alone. API and worker tests need `TEST_DATABASE_URL` / `TEST_REDIS_URL` when only
one container may run (see `docs/getting-started.md`).

## 2. Backup

Take a manual run of the **Backup** workflow (Actions → Backup → Run workflow) and restore it into
a scratch Neon branch as in [production.md § Restore](../deployment/production.md#restore). Note
the time it took. This is the way back if a migration goes wrong after it has applied.

## 3. Migration preflight (production database, read-only)

v2 adds six migrations (`20261019120000_*` … `20261019180002_*`). They add enum values, columns,
check constraints and indexes; no column or table is dropped. Two unique indexes are replaced by
wider ones (`attendees (booking_id, email)` becomes active attendees only; `answers` gains
`attendee_id`). The check constraints
validate existing rows, so make sure none would fail:

```sql
-- Must be 0: a PENDING booking from before v2 would break "bookings_pending_expires".
SELECT count(*) FROM bookings WHERE status = 'PENDING';
```

Each `ALTER TABLE … ADD CONSTRAINT` takes a short exclusive lock on `bookings` while it checks the
rows; at this size that is well under a second. The per-host exclusion constraint is unchanged
(it already covered `PENDING` since Phase 6), so the plan's "recreate the constraint" step does not
apply.

## 4. One-time setup for embeds (owner)

Follow [embeds.md § One-time setup](../deployment/embeds.md#one-time-setup-owner): sync the
Blueprint so `scheduler-embed` exists, add its DNS record and custom domain, and add
`embed.schedulr.piyushydv.com` to the Turnstile widget's hostnames.

## 5. Deploy

Merge to `main`. `deploy.yml` waits for CI, deploys to the instance and waits for
`/api/v1/meta` to report the new commit. Migrations run first (the compose `migrate` service); a
failing migration stops the deploy and the previous containers keep serving.

## 6. Checks after the deploy (about 20 minutes)

```bash
# Framing: only the embed site's booking pages may be framed.
curl -sI https://embed.schedulr.piyushydv.com/embed/<you>/<event> | grep -iE 'frame|content-security'
curl -sI https://schedulr.piyushydv.com/app | grep -iE 'frame|content-security'
curl -sI https://embed.schedulr.piyushydv.com/app | grep -i location

# The embed script: both paths, gzip under 10 KB, long cache on the versioned one.
curl -s -H 'Accept-Encoding: gzip' -o /dev/null -w '%{size_download}\n' \
  https://schedulr.piyushydv.com/embed/v1/embed.js
curl -sI https://schedulr.piyushydv.com/embed/v1/embed.js | grep -i cache-control

# Rate limits on the new public endpoints answer 429 on a burst.
for i in $(seq 1 12); do curl -s -o /dev/null -w '%{http_code} ' \
  -X POST https://schedulr.piyushydv.com/api/v1/public/approvals/not-a-real-token; done; echo
```

Then by hand, with your own account:

1. Make a group event (Invitee options → Seats per time = 3). Book it from two phones or browsers;
   the second sees "2 seats left". Cancel one from its email's manage link; the owner's booking
   row shows "1 of 3 seats taken".
2. Turn on "Requires approval" on another event. Book it; open the owner email **in Gmail**, press
   Approve, confirm on the page. The invitee gets the confirmation with `.ics` (and a Meet link if
   Google is connected).
3. Put the snippet from Share & embed → Embed on a page of your own site (any https page). Book
   inline and through the popup; check that `Schedulr('on', 'booking.completed', …)` fires.
4. Paste an event link into a social preview checker (on the Cloudflare Pages path only; Caddy
   shows the default site preview, see `docs/api/share.md`). Scan its QR code with a phone.

## 7. Load smoke (optional on the free plan)

`infra/load/group-seats.k6.js` sends 50 virtual users at a group event's slots and joins for a
minute. Against production it books real seats and sends real emails, so run it only against a
local or throwaway copy:

```bash
k6 run -e BASE_URL=http://localhost:3100 -e USERNAME=<you> -e EVENT_SLUG=<group-event> \
  infra/load/group-seats.k6.js
psql "$DATABASE_URL" -f infra/load/oversold-seats.sql     # must return 0 rows
```

From one machine most joins answer 429 (10 bookings per IP per 10 minutes); the run still checks
latency and that nothing returns 5xx. The seat limit itself is proven by `pnpm test:races`.

## 8. Watch for 24 hours

- Logs (`docker compose logs`, [production.md](../deployment/production.md#on-the-instance)): no `error` lines from `approvals`, `group` or `share`; worker heartbeat present.
- Resend's log: approval and request emails delivered (each request sends two emails, so the
  100-a-day free tier runs out faster).
- `SELECT count(*) FROM bookings WHERE status = 'PENDING' AND approval_expires_at < now();` stays
  at 0 (the 10-minute sweep expires anything overdue).

## Rollback

v2's migrations stay applied either way (PostgreSQL cannot drop enum values). v1's code ignores
the new columns and indexes, but its Prisma client **fails on rows that use the new enum values**:
an event type of kind `GROUP`, or a booking or attendee that is `PENDING`, `DECLINED` or `EXPIRED`.

- **Before anyone has made a group event or a request** (the first hours): run the Deploy
  workflow with `ref` = the last v1 commit. Check with
  `SELECT count(*) FROM event_types WHERE kind = 'GROUP';` and
  `SELECT count(*) FROM bookings WHERE status IN ('PENDING', 'DECLINED', 'EXPIRED');` (both 0).
- **After that:** fix forward instead. A rollback would break the owner's booking list and every
  page that reads those rows.
- **Embeds only:** point the `embed.schedulr` DNS record away (or answer it with a 404 in the
  Caddyfile). Host pages then show an empty frame and
  nothing else breaks. Keep `/embed/v1/embed.js` on the main site once it has been published:
  other sites cache it.
