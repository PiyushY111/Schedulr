-- Raw migration: rules Prisma cannot express for the Phase 6 booking tables.
-- btree_gist (uuid equality inside a GiST index) comes from 20260929000000_extensions.

ALTER TABLE "bookings"
  ADD CONSTRAINT "bookings_time_valid" CHECK ("end_utc" > "start_utc"),
  ADD CONSTRAINT "bookings_duration_matches"
    CHECK ("duration_min" > 0 AND "end_utc" - "start_utc" = make_interval(mins => "duration_min")),
  ADD CONSTRAINT "bookings_uid_format" CHECK ("uid" ~ '^[0-9A-Za-z]{22}$'),
  ADD CONSTRAINT "bookings_reschedule_count" CHECK ("reschedule_count" >= 0),
  ADD CONSTRAINT "bookings_version_positive" CHECK ("version" >= 1),
  ADD CONSTRAINT "bookings_cancelled_by"
    CHECK ("cancelled_by" IS NULL OR "cancelled_by" IN ('owner', 'invitee')),
  -- A cancelled booking says when and by whom; nothing else carries those fields.
  ADD CONSTRAINT "bookings_cancellation_shape" CHECK (
    ("status" = 'CANCELLED') = ("cancelled_at" IS NOT NULL AND "cancelled_by" IS NOT NULL)
  ),
  ADD CONSTRAINT "bookings_idempotency_pair"
    CHECK (("idempotency_key" IS NULL) = ("request_hash" IS NULL));

-- The guarantee against double-booking: a host's active bookings never overlap.
-- Half-open ranges allow back-to-back meetings; cancelled and superseded rows never block.
-- Buffers are enforced by the booking transaction's re-check, not here (decision D6).
-- Phase 13 moves this to BookingHost.
ALTER TABLE "bookings"
  ADD CONSTRAINT "bookings_no_overlap_per_host"
  EXCLUDE USING gist (
    "host_id" WITH =,
    tstzrange("start_utc", "end_utc", '[)') WITH &&
  )
  WHERE ("status" IN ('PENDING', 'CONFIRMED'));

ALTER TABLE "attendees"
  ADD CONSTRAINT "attendees_name_present" CHECK (length(btrim("name")) > 0);

ALTER TABLE "questions"
  ADD CONSTRAINT "questions_label_present" CHECK (length(btrim("label")) > 0),
  ADD CONSTRAINT "questions_position" CHECK ("position" >= 0),
  -- Selects need choices; other types have none.
  ADD CONSTRAINT "questions_options_shape" CHECK (
    CASE WHEN "type" IN ('SINGLE_SELECT', 'MULTI_SELECT')
      THEN cardinality("options") BETWEEN 1 AND 50
      ELSE cardinality("options") = 0
    END
  );

ALTER TABLE "booking_events"
  ADD CONSTRAINT "booking_events_actor" CHECK ("actor" IN ('owner', 'invitee', 'system'));

ALTER TABLE "domain_events"
  ADD CONSTRAINT "domain_events_attempts" CHECK ("attempts" >= 0);
