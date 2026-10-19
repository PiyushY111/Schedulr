-- Phase 13 M1, step 3 of 4 (preflight + constraint): no host is ever double-booked, per user, on
-- booking_hosts. Takes ACCESS EXCLUSIVE briefly (exclusion constraints cannot be NOT VALID): run
-- in a quiet window. Reference copy and rationale: packages/db/sql/booking-exclusion.sql.

-- Preflight (packages/db/sql/preflight-booking-host-overlaps.sql): refuse to go on if any active
-- rows of one user overlap. Bookings already had the same guarantee, so this should never fire.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "booking_hosts" a
    JOIN "booking_hosts" b
      ON a."user_id" = b."user_id" AND a."booking_id" < b."booking_id"
     AND tstzrange(a."start_utc", a."end_utc", '[)') && tstzrange(b."start_utc", b."end_utc", '[)')
    WHERE a."active" AND b."active"
  ) THEN
    RAISE EXCEPTION 'booking_hosts has overlapping active rows: run preflight-booking-host-overlaps.sql';
  END IF;
END $$;

ALTER TABLE "booking_hosts"
  ADD CONSTRAINT "booking_host_no_overlap"
  EXCLUDE USING gist (
    "user_id" WITH =,
    tstzrange("start_utc", "end_utc", '[)') WITH &&
  )
  WHERE ("active");
