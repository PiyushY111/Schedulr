-- Phase 13 M7: after the k6 run (round-robin-and-collective.k6.js), no user may hold two
-- overlapping active booking_hosts rows (organizer or co-host, any event). Expect zero rows:
-- the exclusion constraint makes this impossible; this checks it held under load.
SELECT a.user_id,
       a.booking_id AS first_booking,
       b.booking_id AS second_booking,
       a.start_utc,
       a.end_utc
FROM booking_hosts a
JOIN booking_hosts b
  ON a.user_id = b.user_id
 AND a.booking_id < b.booking_id
 AND tstzrange(a.start_utc, a.end_utc) && tstzrange(b.start_utc, b.end_utc)
WHERE a.active AND b.active;
