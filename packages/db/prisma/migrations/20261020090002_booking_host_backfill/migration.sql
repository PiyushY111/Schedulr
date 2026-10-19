-- Phase 13 M1, step 2 of 4 (backfill): an ORGANIZER row for every booking that predates the
-- table, in batches of 5 000 by id (the table is small today; the pattern is for later copies).
-- Idempotent: re-running inserts nothing. Check with packages/db/sql/verify-booking-host-parity.sql.

DO $$
DECLARE
  last_id UUID := '00000000-0000-0000-0000-000000000000';
  batch_size CONSTANT INT := 5000;
  next_id UUID;
BEGIN
  LOOP
    SELECT "id" INTO next_id FROM (
      SELECT "id" FROM "bookings" WHERE "id" > last_id ORDER BY "id" LIMIT batch_size
    ) AS batch ORDER BY "id" DESC LIMIT 1;
    EXIT WHEN next_id IS NULL;

    INSERT INTO "booking_hosts" ("booking_id", "user_id", "role", "start_utc", "end_utc", "active")
    SELECT "id", "host_id", 'ORGANIZER', "start_utc", "end_utc", "booking_holds_time"("status")
    FROM "bookings"
    WHERE "id" > last_id AND "id" <= next_id
    ON CONFLICT ("booking_id", "user_id") DO NOTHING;

    last_id := next_id;
  END LOOP;
END $$;
