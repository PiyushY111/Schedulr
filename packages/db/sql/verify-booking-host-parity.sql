-- Phase 13 M1 parity: must return 0 rows after the backfill (and at any time after).
-- One row per booking that breaks a rule, with the rule it breaks:
--   organizer_count  not exactly one ORGANIZER row
--   organizer_user   the ORGANIZER row is not bookings.host_id
--   range            a host row's start/end differs from the booking's
--   active           a host row's active flag disagrees with the booking's status
WITH organizers AS (
  SELECT b."id" AS "booking_id", count(h."user_id") AS "n",
         bool_and(h."user_id" = b."host_id") AS "same_user"
  FROM "bookings" b
  LEFT JOIN "booking_hosts" h ON h."booking_id" = b."id" AND h."role" = 'ORGANIZER'
  GROUP BY b."id"
)
SELECT "booking_id", 'organizer_count' AS "problem" FROM organizers WHERE "n" <> 1
UNION ALL
SELECT "booking_id", 'organizer_user' FROM organizers WHERE "n" = 1 AND NOT "same_user"
UNION ALL
SELECT DISTINCT b."id", 'range'
FROM "bookings" b JOIN "booking_hosts" h ON h."booking_id" = b."id"
WHERE h."start_utc" <> b."start_utc" OR h."end_utc" <> b."end_utc"
UNION ALL
SELECT DISTINCT b."id", 'active'
FROM "bookings" b JOIN "booking_hosts" h ON h."booking_id" = b."id"
WHERE h."active" <> (b."status" IN ('PENDING', 'CONFIRMED'))
ORDER BY 1, 2;
