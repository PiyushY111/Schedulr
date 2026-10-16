# Runbook: inspecting and releasing durable holds

Durable holds (`slot_holds`) hide a poll's options until its deadline, or a snippet's
times for up to 24 h. A hold counts only while `released_at IS NULL AND expires_at > now()`. That
is decided at read time, so a hold never outlives its expiry, even if the `hold-expire` job never
runs. The job only bumps the slots cache. See
[ADR-0012](../adr/0012-advisory-lock-for-holds-and-bookings.md).

## Symptoms

- A time is missing from the booking page, but nothing is booked then.
- Creating a poll or snippet answers `429 RATE_LIMITED` ("Too many times are held"): the owner has
  200 live holds (`MAX_ACTIVE_HOLDS_PER_OWNER`).
- A public booking answers `409 SLOT_HELD`.

## Release through the app first

| Source                         | How the owner releases it                                                                                         |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| Poll (`source = 'POLL'`)       | Cancel or finalize the poll. Both release every hold of the poll.                                                 |
| Snippet (`source = 'SNIPPET'`) | Revoke the snippet (`POST /api/v1/share-snippets/:id/revoke`). Booking one of its times also releases the others. |

To book over a hold without releasing it, the owner uses "Book anyway" in the owner calendar.

## Inspect

```sql
-- Live holds of an owner, with where they come from.
SELECT id, source, source_id, option_ref, start_utc, end_utc, expires_at, created_at
FROM slot_holds
WHERE owner_id = '<owner-uuid>' AND released_at IS NULL AND expires_at > now()
ORDER BY start_utc;

-- Holds covering one time (UTC).
SELECT id, source, source_id, expires_at
FROM slot_holds
WHERE owner_id = '<owner-uuid>' AND released_at IS NULL AND expires_at > now()
  AND start_utc < '<end>' AND end_utc > '<start>';

-- Which poll or snippet a hold belongs to.
SELECT id, title, status, deadline FROM polls WHERE id = '<source_id>';
SELECT id, revoked_at, booking_id, expires_at FROM share_snippets WHERE id = '<source_id>';
```

## Release by hand (last resort)

Only when the app path is unavailable, such as an orphaned source row after a failed migration.

1. Release with the app's rule: stamp `released_at`, never delete the row (it is the audit trail).

   ```sql
   UPDATE slot_holds
   SET released_at = greatest(now(), created_at)
   WHERE owner_id = '<owner-uuid>' AND source = '<POLL|SNIPPET>' AND source_id = '<source_id>'
     AND released_at IS NULL;
   ```

   `greatest(now(), created_at)` satisfies `slot_holds_released_after_created` even if the
   database clock is behind the app clock that stamped `created_at`.

2. Clear the owner's cached slots so pages update now, not after the cache TTL:
   `redis-cli INCR avail:ver:<owner-uuid>`.
3. Reload the booking page and check that the time is offered again.

## Never

- `DELETE FROM slot_holds`: the row shows why a time was hidden, and when it was released.
- Release holds of an open poll without telling the owner: voters chose those times expecting
  them to be kept.
