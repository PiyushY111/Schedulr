-- Raw migration: rules Prisma cannot express for the Phase 5 calendar tables.

-- At most one destination calendar per owner (bookings are written there).
CREATE UNIQUE INDEX "calendars_one_destination_per_user"
  ON "calendars" ("user_id") WHERE "is_destination";

ALTER TABLE "calendars"
  ADD CONSTRAINT "calendars_access_role"
    CHECK ("access_role" IN ('freeBusyReader', 'reader', 'writer', 'owner')),
  -- Only a calendar we can write to can receive bookings.
  ADD CONSTRAINT "calendars_destination_writable"
    CHECK (NOT "is_destination" OR "access_role" IN ('writer', 'owner'));

ALTER TABLE "busy_blocks"
  ADD CONSTRAINT "busy_blocks_valid_range" CHECK ("end_utc" > "start_utc"),
  ADD CONSTRAINT "busy_blocks_transparency" CHECK ("transparency" IN ('opaque', 'transparent')),
  ADD CONSTRAINT "busy_blocks_self_response" CHECK (
    "self_response" IS NULL OR
    "self_response" IN ('accepted', 'declined', 'tentative', 'needsAction'));

-- Range lookups for the slots endpoint (btree_gist: uuid equality inside a GiST index).
CREATE INDEX "busy_blocks_calendar_range"
  ON "busy_blocks" USING gist ("calendar_id", tstzrange("start_utc", "end_utc", '[)'));

ALTER TABLE "calendar_connections"
  ADD CONSTRAINT "calendar_connections_error_pair"
    CHECK (("last_error" IS NULL) = ("last_error_at" IS NULL));
