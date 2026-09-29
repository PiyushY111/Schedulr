-- Raw migration: rules Prisma cannot express. The database rejects invalid data even if the app
-- has a bug; the shared Zod schemas enforce the same rules first, with friendly messages.

-- Event types ---------------------------------------------------------------------------------
-- Slug unique per owner among live rows (soft-deleted rows free their slug). citext: case-insensitive.
CREATE UNIQUE INDEX "event_types_owner_slug_active"
  ON "event_types" ("owner_id", "slug") WHERE "deleted_at" IS NULL;

ALTER TABLE "event_types"
  -- ::text because citext's ~ is case-insensitive; slugs are stored lowercase.
  ADD CONSTRAINT "event_types_slug_format"
    CHECK ("slug"::text ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length("slug") <= 60),
  ADD CONSTRAINT "event_types_durations_count" CHECK (cardinality("durations") BETWEEN 1 AND 6),
  ADD CONSTRAINT "event_types_durations_range"
    CHECK (5 <= ALL ("durations") AND 720 >= ALL ("durations")),
  ADD CONSTRAINT "event_types_default_in_durations" CHECK ("default_duration" = ANY ("durations")),
  ADD CONSTRAINT "event_types_color_hex" CHECK ("color" ~ '^#[0-9a-fA-F]{6}$');

-- Settings ------------------------------------------------------------------------------------
ALTER TABLE "event_type_settings"
  ADD CONSTRAINT "event_type_settings_buffers"
    CHECK ("buffer_before_min" BETWEEN 0 AND 240 AND "buffer_after_min" BETWEEN 0 AND 240),
  ADD CONSTRAINT "event_type_settings_notice" CHECK ("min_notice_min" BETWEEN 0 AND 129600),
  ADD CONSTRAINT "event_type_settings_window" CHECK (
    ("window_type" = 'ROLLING' AND "window_rolling_days" BETWEEN 1 AND 365
       AND "window_start_date" IS NULL AND "window_end_date" IS NULL) OR
    ("window_type" = 'RANGE' AND "window_start_date" IS NOT NULL
       AND "window_end_date" >= "window_start_date" AND "window_rolling_days" IS NULL) OR
    ("window_type" = 'INDEFINITE' AND "window_rolling_days" IS NULL
       AND "window_start_date" IS NULL AND "window_end_date" IS NULL)),
  ADD CONSTRAINT "event_type_settings_limits" CHECK (
    ("daily_limit" IS NULL OR "daily_limit" BETWEEN 1 AND 50) AND
    ("weekly_limit" IS NULL OR "weekly_limit" BETWEEN 1 AND 250) AND
    ("daily_limit" IS NULL OR "weekly_limit" IS NULL OR "weekly_limit" >= "daily_limit")),
  ADD CONSTRAINT "event_type_settings_guests" CHECK (
    ("allow_guests" = false AND "max_guests" = 0) OR
    ("allow_guests" = true AND "max_guests" BETWEEN 1 AND 10)),
  ADD CONSTRAINT "event_type_settings_redirect_https"
    CHECK ("redirect_url" IS NULL OR "redirect_url" LIKE 'https://%'),
  ADD CONSTRAINT "event_type_settings_time_zone_mode" CHECK (
    ("time_zone_mode" = 'INVITEE' AND "fixed_time_zone" IS NULL) OR
    ("time_zone_mode" = 'FIXED' AND "fixed_time_zone" IS NOT NULL));

-- Schedules: at most one default per owner -----------------------------------------------------
CREATE UNIQUE INDEX "schedules_one_default_per_owner" ON "schedules" ("owner_id") WHERE "is_default";

-- Weekly rules: valid minutes, no overlapping ranges on the same weekday -----------------------
-- int4range is half-open [start, end): 09:00–12:00 and 12:00–17:00 touch but do not overlap.
ALTER TABLE "availability_rules"
  ADD CONSTRAINT "availability_rules_weekday" CHECK ("weekday" BETWEEN 1 AND 7),
  ADD CONSTRAINT "availability_rules_minutes"
    CHECK ("start_minute" >= 0 AND "end_minute" <= 1440 AND "start_minute" < "end_minute"),
  ADD CONSTRAINT "availability_rules_no_overlap" EXCLUDE USING gist (
    "schedule_id" WITH =, "weekday" WITH =, int4range("start_minute", "end_minute") WITH &&);

-- Overrides: unavailable XOR 1–10 ranges ------------------------------------------------------
ALTER TABLE "date_overrides"
  ADD CONSTRAINT "date_overrides_shape" CHECK (
    ("unavailable" AND "ranges" = '[]'::jsonb) OR
    (NOT "unavailable" AND jsonb_typeof("ranges") = 'array'
       AND jsonb_array_length("ranges") BETWEEN 1 AND 10));
