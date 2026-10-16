-- Reference copy of the double-booking guarantee (the live definition is in
-- prisma/migrations/20260930060001_booking_constraints/migration.sql).
--
-- Why: two invitees can pass every application check at the same moment. Postgres rejects
-- the second INSERT (SQLSTATE 23P01, exclusion_violation), and the API answers 409 SLOT_TAKEN.
--
-- '[)'           half-open: 10:00–10:30 and 10:30–11:00 do not overlap.
-- WHERE status   CANCELLED and RESCHEDULED rows never block; cancelling frees the time at once.
-- host_id WITH = needs btree_gist (uuid equality in a GiST index).
-- Buffers        not here (decision D6): they change per event and are re-checked in the
--                booking transaction.
-- Phase 13       collective events move this constraint to BookingHost (one row per host).
ALTER TABLE "bookings"
  ADD CONSTRAINT "bookings_no_overlap_per_host"
  EXCLUDE USING gist (
    "host_id" WITH =,
    tstzrange("start_utc", "end_utc", '[)') WITH &&
  )
  WHERE ("status" IN ('PENDING', 'CONFIRMED'));
