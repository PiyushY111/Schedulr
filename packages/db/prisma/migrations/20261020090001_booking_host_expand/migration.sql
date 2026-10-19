-- Phase 13 M1, step 1 of 4 (expand): one row per host of a booking. The overlap guarantee moves
-- here in *_booking_host_constraint; until then `bookings_no_overlap_per_host` still holds.

CREATE TABLE "booking_hosts" (
  "booking_id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "role" "booking_host_role" NOT NULL DEFAULT 'HOST',
  "start_utc" TIMESTAMPTZ(3) NOT NULL,
  "end_utc" TIMESTAMPTZ(3) NOT NULL,
  "active" BOOLEAN NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "booking_hosts_pkey" PRIMARY KEY ("booking_id", "user_id"),
  CONSTRAINT "booking_hosts_range" CHECK ("end_utc" > "start_utc")
);

CREATE INDEX "booking_hosts_user_id_start_utc_idx" ON "booking_hosts" ("user_id", "start_utc");

-- One organizer per booking (collective events add HOST rows beside it).
CREATE UNIQUE INDEX "booking_hosts_one_organizer" ON "booking_hosts" ("booking_id")
  WHERE "role" = 'ORGANIZER';

ALTER TABLE "booking_hosts"
  ADD CONSTRAINT "booking_hosts_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "booking_hosts"
  ADD CONSTRAINT "booking_hosts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

-- The statuses that hold a host's time (same predicate as the Phase 6/12 constraint).
CREATE FUNCTION "booking_holds_time"(status "booking_status") RETURNS BOOLEAN
  LANGUAGE sql IMMUTABLE AS $$ SELECT status IN ('PENDING', 'CONFIRMED') $$;

-- Every booking gets its ORGANIZER row in the same statement, whichever code path inserts it
-- (API, worker, seed, tests): no write path can forget it, so the constraint always applies.
CREATE FUNCTION "booking_host_insert_organizer"() RETURNS TRIGGER
  LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO "booking_hosts" ("booking_id", "user_id", "role", "start_utc", "end_utc", "active")
  VALUES (NEW."id", NEW."host_id", 'ORGANIZER', NEW."start_utc", NEW."end_utc",
          "booking_holds_time"(NEW."status"))
  ON CONFLICT ("booking_id", "user_id") DO NOTHING;
  RETURN NULL;
END $$;

CREATE TRIGGER "booking_host_organizer"
  AFTER INSERT ON "bookings"
  FOR EACH ROW EXECUTE FUNCTION "booking_host_insert_organizer"();

-- D2: a reschedule, cancel, approval or reassignment of the booking moves every host row with
-- it, inside the same statement, so an overlap fails (and rolls back) the booking transaction.
CREATE FUNCTION "booking_host_sync_rows"() RETURNS TRIGGER
  LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."host_id" IS DISTINCT FROM OLD."host_id" THEN
    -- The new organizer may already be a HOST of the booking: it becomes the organizer row.
    DELETE FROM "booking_hosts"
      WHERE "booking_id" = NEW."id" AND "user_id" = NEW."host_id" AND "role" = 'HOST';
    UPDATE "booking_hosts" SET "user_id" = NEW."host_id"
      WHERE "booking_id" = NEW."id" AND "role" = 'ORGANIZER';
  END IF;
  UPDATE "booking_hosts"
    SET "start_utc" = NEW."start_utc",
        "end_utc" = NEW."end_utc",
        "active" = "booking_holds_time"(NEW."status")
    WHERE "booking_id" = NEW."id";
  RETURN NULL;
END $$;

CREATE TRIGGER "booking_host_sync"
  AFTER UPDATE OF "start_utc", "end_utc", "status", "host_id" ON "bookings"
  FOR EACH ROW
  WHEN (
    NEW."start_utc" IS DISTINCT FROM OLD."start_utc"
    OR NEW."end_utc" IS DISTINCT FROM OLD."end_utc"
    OR NEW."status" IS DISTINCT FROM OLD."status"
    OR NEW."host_id" IS DISTINCT FROM OLD."host_id"
  )
  EXECUTE FUNCTION "booking_host_sync_rows"();
