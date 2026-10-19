-- Phase 13 M3: round robin. "Reset fairness" sets this; assignment counts only bookings created
-- after it (and within the rolling 30-day window, D4).

ALTER TABLE "event_types" ADD COLUMN "round_robin_since" TIMESTAMPTZ(3);

-- The fairness count: an event's bookings per organizer, newest first.
CREATE INDEX "bookings_event_type_id_host_id_created_at_idx" ON "bookings" ("event_type_id", "host_id", "created_at");
