-- Phase 13 M1 preflight: must return 0 rows before booking_host_no_overlap is added
-- (*_booking_host_constraint runs the same check and refuses to continue otherwise).
-- Each row is a pair of active host rows of one user whose times overlap.
SELECT a."user_id", a."booking_id" AS "first_booking_id", b."booking_id" AS "second_booking_id",
       a."start_utc" AS "first_start", b."start_utc" AS "second_start"
FROM "booking_hosts" a
JOIN "booking_hosts" b
  ON a."user_id" = b."user_id" AND a."booking_id" < b."booking_id"
 AND tstzrange(a."start_utc", a."end_utc", '[)') && tstzrange(b."start_utc", b."end_utc", '[)')
WHERE a."active" AND b."active"
ORDER BY a."user_id", a."start_utc";
