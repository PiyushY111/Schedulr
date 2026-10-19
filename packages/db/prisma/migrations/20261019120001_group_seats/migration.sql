-- Phase 12 M0: group sessions and approvals. A GROUP slot is one session booking (the per-host
-- exclusion constraint still applies to it) with many attendees; joining adds attendees, never
-- bookings. The exclusion constraint already counts PENDING as active (Phase 6), so approvals
-- need no change there.

-- Event settings ------------------------------------------------------------------------------
ALTER TABLE "event_type_settings"
  ADD COLUMN "seat_limit" INTEGER,
  ADD COLUMN "show_attendees" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "requires_approval" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "approval_expiry_hours" INTEGER NOT NULL DEFAULT 24;

-- Whether the event is GROUP is checked by the API (it is on another table).
ALTER TABLE "event_type_settings"
  ADD CONSTRAINT "event_type_settings_seat_limit" CHECK ("seat_limit" IS NULL OR "seat_limit" BETWEEN 2 AND 500),
  ADD CONSTRAINT "event_type_settings_approval_expiry" CHECK ("approval_expiry_hours" BETWEEN 1 AND 168);

-- Bookings ------------------------------------------------------------------------------------
ALTER TABLE "bookings"
  ADD COLUMN "seat_limit" INTEGER,
  ADD COLUMN "seats_taken" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "approval_expires_at" TIMESTAMPTZ(3),
  ADD COLUMN "decided_at" TIMESTAMPTZ(3),
  ADD COLUMN "decided_by" TEXT;

ALTER TABLE "bookings"
  -- The second line of defence against overselling (the join transaction checks first).
  ADD CONSTRAINT "bookings_seats" CHECK (
    "seats_taken" >= 0 AND ("seat_limit" IS NULL OR "seats_taken" <= "seat_limit")
  ),
  -- Only sessions count seats.
  ADD CONSTRAINT "bookings_seats_session_only" CHECK ("seat_limit" IS NOT NULL OR "seats_taken" = 0),
  ADD CONSTRAINT "bookings_seat_limit_positive" CHECK ("seat_limit" IS NULL OR "seat_limit" >= 1),
  ADD CONSTRAINT "bookings_decided_by" CHECK ("decided_by" IS NULL OR "decided_by" IN ('owner', 'system'));

-- One active session per event and start: concurrent first joiners cannot open two.
CREATE UNIQUE INDEX "booking_group_session_uq"
  ON "bookings" ("event_type_id", "start_utc")
  WHERE "seat_limit" IS NOT NULL AND "status" IN ('CONFIRMED', 'PENDING');

-- Attendees -----------------------------------------------------------------------------------
ALTER TABLE "attendees"
  ADD COLUMN "status" "attendee_status" NOT NULL DEFAULT 'CONFIRMED',
  ADD COLUMN "cancelled_at" TIMESTAMPTZ(3),
  ADD COLUMN "cancel_reason" VARCHAR(1000),
  ADD COLUMN "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

ALTER TABLE "attendees"
  ADD CONSTRAINT "attendees_cancellation_shape" CHECK (("status" = 'CANCELLED') = ("cancelled_at" IS NOT NULL));

-- One active place per email per booking; someone who cancelled may join the session again.
DROP INDEX "attendees_booking_id_email_key";
CREATE UNIQUE INDEX "attendees_booking_email_active"
  ON "attendees" ("booking_id", "email")
  WHERE "status" IN ('CONFIRMED', 'PENDING');
CREATE INDEX "attendees_booking_id_idx" ON "attendees" ("booking_id");

-- Booking tokens ------------------------------------------------------------------------------
-- A group attendee's own manage and .ics links.
ALTER TABLE "booking_tokens" ADD COLUMN "attendee_id" UUID;
CREATE INDEX "booking_tokens_attendee_id_idx" ON "booking_tokens" ("attendee_id");
ALTER TABLE "booking_tokens"
  ADD CONSTRAINT "booking_tokens_attendee_id_fkey" FOREIGN KEY ("attendee_id")
  REFERENCES "attendees" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
