-- DropIndex
DROP INDEX "availability_rules_schedule_id_weekday_idx";

-- CreateIndex
CREATE INDEX "availability_rules_schedule_id_weekday_start_minute_idx" ON "availability_rules"("schedule_id", "weekday", "start_minute");

-- Hardening from the Phase 3 M0 database review ------------------------------------------------
-- A CHECK passes when its expression is NULL, so every branch below says IS NOT NULL explicitly.

ALTER TABLE "event_type_settings"
  DROP CONSTRAINT "event_type_settings_window",
  ADD CONSTRAINT "event_type_settings_window" CHECK (
    ("window_type" = 'ROLLING' AND "window_rolling_days" IS NOT NULL
       AND "window_rolling_days" BETWEEN 1 AND 365
       AND "window_start_date" IS NULL AND "window_end_date" IS NULL) OR
    ("window_type" = 'RANGE' AND "window_start_date" IS NOT NULL AND "window_end_date" IS NOT NULL
       AND "window_end_date" >= "window_start_date" AND "window_rolling_days" IS NULL) OR
    ("window_type" = 'INDEFINITE' AND "window_rolling_days" IS NULL
       AND "window_start_date" IS NULL AND "window_end_date" IS NULL)),
  -- Fed to the Phase 4 slot engine: 0 or negative steps would loop.
  ADD CONSTRAINT "event_type_settings_slot_step"
    CHECK ("slot_step_min" IS NULL OR "slot_step_min" BETWEEN 5 AND 1440),
  ADD CONSTRAINT "event_type_settings_policy" CHECK (
    ("reschedule_min_notice_min" IS NULL OR "reschedule_min_notice_min" BETWEEN 0 AND 43200) AND
    ("cancel_min_notice_min" IS NULL OR "cancel_min_notice_min" BETWEEN 0 AND 43200) AND
    ("max_reschedules" IS NULL OR "max_reschedules" BETWEEN 0 AND 10)),
  ADD CONSTRAINT "event_type_settings_fixed_zone_length"
    CHECK ("fixed_time_zone" IS NULL OR char_length("fixed_time_zone") BETWEEN 1 AND 64);

ALTER TABLE "event_types"
  -- The column is nullable at the Prisma level (Int[]); NULL and NULL elements pass ALL/ANY checks.
  ADD CONSTRAINT "event_types_durations_present"
    CHECK ("durations" IS NOT NULL AND array_position("durations", NULL) IS NULL),
  ADD CONSTRAINT "event_types_title_present" CHECK (char_length(btrim("title")) > 0),
  ADD CONSTRAINT "event_types_locations_array" CHECK (
    CASE WHEN jsonb_typeof("locations") = 'array' THEN jsonb_array_length("locations") <= 10 ELSE false END);

ALTER TABLE "schedules"
  ADD CONSTRAINT "schedules_name_present" CHECK (char_length(btrim("name")) > 0),
  ADD CONSTRAINT "schedules_time_zone_length" CHECK (char_length("time_zone") BETWEEN 1 AND 64);

-- Weekly rules: checked per statement (not per row), so a single UPDATE may shift a whole day.
ALTER TABLE "availability_rules"
  DROP CONSTRAINT "availability_rules_no_overlap",
  ADD CONSTRAINT "availability_rules_no_overlap" EXCLUDE USING gist (
    "schedule_id" WITH =, "weekday" WITH =, int4range("start_minute", "end_minute") WITH &&)
    DEFERRABLE INITIALLY IMMEDIATE;

-- Override ranges: every element is { startMinute, endMinute } with integer minutes,
-- 0 <= start < end <= 1440, and no two elements overlap (touching is fine).
CREATE FUNCTION "scheduling_valid_ranges"(ranges jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT CASE
    WHEN jsonb_typeof(ranges) <> 'array' OR jsonb_array_length(ranges) > 10 THEN false
    WHEN EXISTS (
      SELECT 1 FROM jsonb_array_elements(ranges) AS r
      WHERE NOT (
        CASE WHEN jsonb_typeof(r) = 'object'
               AND jsonb_typeof(r -> 'startMinute') = 'number'
               AND jsonb_typeof(r -> 'endMinute') = 'number'
          THEN (r ->> 'startMinute')::numeric % 1 = 0
           AND (r ->> 'endMinute')::numeric % 1 = 0
           AND (r ->> 'startMinute')::numeric >= 0
           AND (r ->> 'endMinute')::numeric <= 1440
           AND (r ->> 'startMinute')::numeric < (r ->> 'endMinute')::numeric
          ELSE false END)
    ) THEN false
    ELSE NOT EXISTS (
      SELECT 1
      FROM jsonb_array_elements(ranges) WITH ORDINALITY AS a(r, i)
      JOIN jsonb_array_elements(ranges) WITH ORDINALITY AS b(r, j) ON a.i < b.j
      WHERE (a.r ->> 'startMinute')::int < (b.r ->> 'endMinute')::int
        AND (b.r ->> 'startMinute')::int < (a.r ->> 'endMinute')::int)
  END
$$;

ALTER TABLE "date_overrides"
  DROP CONSTRAINT "date_overrides_shape",
  -- CASE: Postgres does not promise left-to-right AND, so guard the array functions.
  ADD CONSTRAINT "date_overrides_shape" CHECK (
    CASE WHEN jsonb_typeof("ranges") <> 'array' THEN false
         WHEN "unavailable" THEN "ranges" = '[]'::jsonb
         ELSE jsonb_array_length("ranges") BETWEEN 1 AND 10 END),
  ADD CONSTRAINT "date_overrides_ranges_valid" CHECK ("scheduling_valid_ranges"("ranges"));
