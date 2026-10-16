-- Raw migration: Phase 9 rules Prisma cannot express (global rules, vacations, holiday
-- overrides, booking attention flags). btree_gist comes from 20260929000000_extensions.

-- One rule of each type per owner; focus blocks are the exception (an owner may keep several).
CREATE UNIQUE INDEX "global_rules_owner_type_uniq"
  ON "global_rules" ("owner_id", "type")
  WHERE "type" <> 'FOCUS_BLOCK';

ALTER TABLE "global_rules"
  ADD CONSTRAINT "global_rules_position" CHECK ("position" >= 0),
  -- The shape per type is validated by shared/shared globalRuleSchema; here: an object, always.
  ADD CONSTRAINT "global_rules_config_object" CHECK (jsonb_typeof("config") = 'object');

ALTER TABLE "vacation_periods"
  ADD CONSTRAINT "vacation_periods_dates_valid" CHECK ("end_date" >= "start_date"),
  ADD CONSTRAINT "vacation_periods_message_present"
    CHECK ("message" IS NULL OR length(btrim("message")) > 0),
  -- An owner's time off never overlaps (inclusive dates: back-to-back periods must not share a day).
  ADD CONSTRAINT "vacation_periods_no_overlap"
  EXCLUDE USING gist (
    "owner_id" WITH =,
    daterange("start_date", "end_date", '[]') WITH &&
  );

-- A holiday key marks rows the holiday import owns; nothing else carries one.
ALTER TABLE "date_overrides"
  ADD CONSTRAINT "date_overrides_holiday_key"
    CHECK (("source" = 'HOLIDAY') = ("holiday_key" IS NOT NULL));

ALTER TABLE "calendars"
  ADD CONSTRAINT "calendars_message_number" CHECK ("last_message_number" IS NULL OR "last_message_number" >= 0);

-- A flagged booking always says when it was flagged; clearing removes all three together.
ALTER TABLE "bookings"
  ADD CONSTRAINT "bookings_needs_attention_shape" CHECK (
    ("needs_attention" IS NULL) = ("needs_attention_at" IS NULL)
    AND ("needs_attention" IS NOT NULL OR "needs_attention_detail" IS NULL)
  );
