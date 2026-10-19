-- Reference copy of the double-booking guarantee (the live definition is in
-- prisma/migrations/20261020090003_booking_host_constraint/migration.sql). Phase 6 put it on
-- `bookings`; Phase 13 M1 moved it to `booking_hosts` (one row per host of a booking) and
-- dropped the old one in *_booking_drop_old_exclusion.
--
-- Why: two invitees can pass every application check at the same moment. Postgres rejects
-- the second write (SQLSTATE 23P01, exclusion_violation), and the API answers 409 SLOT_TAKEN.
--
-- '[)'           half-open: 10:00–10:30 and 10:30–11:00 do not overlap.
-- WHERE active   mirrors bookings.status IN ('PENDING', 'CONFIRMED') (triggers keep it in step):
--                CANCELLED, RESCHEDULED, DECLINED and EXPIRED rows never block.
-- user_id WITH = needs btree_gist (uuid equality in a GiST index).
-- Buffers        not here (decision D6): they change per event and are re-checked in the
--                booking transaction.
-- Triggers       booking_host_organizer (AFTER INSERT ON bookings) writes the ORGANIZER row;
--                booking_host_sync (AFTER UPDATE) moves every host row with the booking, so an
--                overlap fails the booking statement itself and the transaction rolls back.
ALTER TABLE "booking_hosts"
  ADD CONSTRAINT "booking_host_no_overlap"
  EXCLUDE USING gist (
    "user_id" WITH =,
    tstzrange("start_utc", "end_utc", '[)') WITH &&
  )
  WHERE ("active");
