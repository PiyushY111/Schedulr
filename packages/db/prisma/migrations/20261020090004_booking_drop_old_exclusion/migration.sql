-- Phase 13 M1, step 4 of 4 (contract): booking_host_no_overlap now carries the guarantee for
-- every host, organizer included (the insert trigger writes that row). bookings.host_id stays
-- as the organizer pointer (emails, .ics ORGANIZER, Google destination calendar).

ALTER TABLE "bookings" DROP CONSTRAINT IF EXISTS "bookings_no_overlap_per_host";
