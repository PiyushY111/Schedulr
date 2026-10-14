-- Raw migration: Phase 11 rules Prisma cannot express. btree_gist (uuid equality inside a GiST
-- index) comes from 20260929000000_extensions. Cross-row rules (3–10 poll options, a deadline in
-- the future, options free when created) are the services' job, not SQL's.

-- Hidden event types (D1) are internal to one-off meetings and polls: they never take a slug the
-- owner might want, so the live-slug index leaves them out (their slugs are random anyway).
DROP INDEX "event_types_owner_slug_active";
CREATE UNIQUE INDEX "event_types_owner_slug_active"
  ON "event_types" ("owner_id", "slug")
  WHERE "deleted_at" IS NULL AND "visibility" <> 'HIDDEN';

-- A ONE_OFF event type is always HIDDEN (the reverse is not required: polls use ONE_OFF too).
ALTER TABLE "event_types"
  ADD CONSTRAINT "event_types_one_off_hidden" CHECK ("kind" <> 'ONE_OFF' OR "visibility" = 'HIDDEN');

-- Single-use links --------------------------------------------------------------------------
ALTER TABLE "single_use_links"
  ADD CONSTRAINT "single_use_links_date_range"
    CHECK ("date_to" IS NULL OR "date_from" IS NULL OR "date_to" >= "date_from"),
  -- Used means "booked": the booking transaction sets both, nothing else sets either.
  ADD CONSTRAINT "single_use_links_used_shape" CHECK (("used_at" IS NULL) = ("booking_id" IS NULL)),
  ADD CONSTRAINT "single_use_links_label_present"
    CHECK ("label" IS NULL OR length(btrim("label")) > 0),
  ADD CONSTRAINT "single_use_links_token_hash_hex" CHECK ("token_hash" ~ '^[0-9a-f]{64}$'),
  -- Hand-picked windows belong to one-off links only, as a JSON array.
  ADD CONSTRAINT "single_use_links_windows_shape" CHECK (
    "windows" IS NULL OR ("kind" = 'ONE_OFF' AND jsonb_typeof("windows") = 'array')
  );

-- Polls -------------------------------------------------------------------------------------
ALTER TABLE "polls"
  ADD CONSTRAINT "polls_title_present" CHECK (length(btrim("title")) > 0),
  ADD CONSTRAINT "polls_duration" CHECK ("duration_min" BETWEEN 5 AND 720),
  ADD CONSTRAINT "polls_token_hash_hex" CHECK ("public_token_hash" ~ '^[0-9a-f]{64}$'),
  -- A finalized poll names its option and its booking; no other status has either.
  ADD CONSTRAINT "polls_finalized_shape" CHECK (
    ("status" = 'FINALIZED') = ("finalized_option_id" IS NOT NULL AND "booking_id" IS NOT NULL)
  ),
  ADD CONSTRAINT "polls_closed_shape" CHECK ("status" = 'OPEN' OR "closed_at" IS NOT NULL);

ALTER TABLE "poll_options"
  ADD CONSTRAINT "poll_options_time_valid" CHECK ("end_utc" > "start_utc"),
  ADD CONSTRAINT "poll_options_position" CHECK ("position" >= 0);

ALTER TABLE "poll_voters"
  ADD CONSTRAINT "poll_voters_name_present" CHECK (length(btrim("name")) > 0),
  ADD CONSTRAINT "poll_voters_token_hash_hex" CHECK ("edit_token_hash" ~ '^[0-9a-f]{64}$');

-- Durable holds (M1) ------------------------------------------------------------------------
ALTER TABLE "slot_holds"
  ADD CONSTRAINT "slot_holds_time_valid" CHECK ("end_utc" > "start_utc"),
  ADD CONSTRAINT "slot_holds_released_after_created"
    CHECK ("released_at" IS NULL OR "released_at" >= "created_at");

-- Sanity: one source never holds the same time twice while its holds are live. Holds of
-- different sources are kept apart by the hold service under the per-host advisory lock.
ALTER TABLE "slot_holds"
  ADD CONSTRAINT "slot_hold_no_overlap_per_source"
  EXCLUDE USING gist (
    "source_id" WITH =,
    tstzrange("start_utc", "end_utc", '[)') WITH &&
  )
  WHERE ("released_at" IS NULL);

-- The slots query: an owner's unreleased holds, filtered by `expires_at > now()`.
CREATE INDEX "slot_holds_owner_active" ON "slot_holds" ("owner_id", "expires_at")
  WHERE "released_at" IS NULL;

-- Share snippets (M6) -----------------------------------------------------------------------
ALTER TABLE "share_snippets"
  ADD CONSTRAINT "share_snippets_slots_array" CHECK (
    jsonb_typeof("slots") = 'array' AND jsonb_array_length("slots") BETWEEN 3 AND 5
  ),
  ADD CONSTRAINT "share_snippets_hold_before_expiry"
    CHECK ("hold_until" IS NULL OR "hold_until" <= "expires_at");
