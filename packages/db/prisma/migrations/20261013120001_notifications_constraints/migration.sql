-- Raw migration: Phase 10 rules Prisma cannot express. pg_trgm comes from 20260930060002.

-- Templates: one global and one per event type for each (owner, trigger, audience). A plain
-- unique index would let any number of NULL event types through.
CREATE UNIQUE INDEX "notification_template_global_uq"
  ON "notification_templates" ("owner_id", "trigger", "audience")
  WHERE "event_type_id" IS NULL;
CREATE UNIQUE INDEX "notification_template_event_uq"
  ON "notification_templates" ("owner_id", "trigger", "audience", "event_type_id")
  WHERE "event_type_id" IS NOT NULL;

ALTER TABLE "notification_templates"
  ADD CONSTRAINT "notification_templates_subject_present" CHECK (length(btrim("subject")) > 0),
  ADD CONSTRAINT "notification_templates_body_length"
    CHECK (length("body") BETWEEN 1 AND 20000);

ALTER TABLE "booking_feedback"
  ADD CONSTRAINT "booking_feedback_rating_range" CHECK ("rating" BETWEEN 1 AND 5);

-- Follow-up: 0 minutes … 7 days after the end; an external feedback page needs an https URL.
ALTER TABLE "event_type_settings"
  ADD CONSTRAINT "event_type_settings_follow_up_offset"
    CHECK ("follow_up_offset_min" BETWEEN 0 AND 10080),
  ADD CONSTRAINT "event_type_settings_feedback_url"
    CHECK (
      "feedback_url" IS NULL OR "feedback_url" LIKE 'https://%'
    ),
  ADD CONSTRAINT "event_type_settings_feedback_external"
    CHECK ("feedback_mode" <> 'EXTERNAL' OR "feedback_url" IS NOT NULL);

ALTER TABLE "notification_preferences"
  ADD CONSTRAINT "notification_preferences_channels_object" CHECK (jsonb_typeof("channels") = 'object'),
  ADD CONSTRAINT "notification_preferences_tracking_object"
    CHECK (jsonb_typeof("email_tracking") = 'object'),
  ADD CONSTRAINT "notification_preferences_agenda_time"
    CHECK ("agenda_local_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  ADD CONSTRAINT "notification_preferences_weekly_time"
    CHECK ("weekly_local_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  ADD CONSTRAINT "notification_preferences_weekly_weekday" CHECK ("weekly_weekday" BETWEEN 1 AND 7);

-- Push services are https only (RFC 8030); failures count up to the deletion threshold.
ALTER TABLE "push_subscriptions"
  ADD CONSTRAINT "push_subscriptions_endpoint_https" CHECK ("endpoint" LIKE 'https://%'),
  ADD CONSTRAINT "push_subscriptions_failure_count" CHECK ("failure_count" >= 0);

-- One ACTIVE DKIM key per domain: the mailer signs with exactly one (M9 rotation).
CREATE UNIQUE INDEX "dkim_one_active" ON "dkim_keys" ("domain_id") WHERE "status" = 'ACTIVE';

-- One open alert per key: re-opening an alert updates it instead of stacking duplicates (M7).
CREATE UNIQUE INDEX "email_alerts_one_open" ON "email_alerts" ("key") WHERE "resolved_at" IS NULL;

ALTER TABLE "email_daily_stats"
  ADD CONSTRAINT "email_daily_stats_provider_group"
    CHECK ("provider_group" IN ('gmail', 'outlook', 'yahoo', 'apple', 'other'));

ALTER TABLE "email_messages"
  ADD CONSTRAINT "email_messages_provider_group"
    CHECK ("provider_group" IS NULL OR "provider_group" IN ('gmail', 'outlook', 'yahoo', 'apple', 'other')),
  ADD CONSTRAINT "email_messages_not_resent_from_self" CHECK ("resent_from_id" <> "id");

ALTER TABLE "dmarc_records" ADD CONSTRAINT "dmarc_records_count" CHECK ("count" >= 0);

-- Message log search (M6): infix ILIKE on recipient and subject. to_email is citext, so its
-- index is on the text value (as for attendees in 20260930060002).
CREATE INDEX "email_messages_to_email_trgm" ON "email_messages" USING gin (("to_email"::text) gin_trgm_ops);
CREATE INDEX "email_messages_subject_trgm" ON "email_messages" USING gin ("subject" gin_trgm_ops);
-- Message log default order (newest first) with a keyset cursor.
CREATE INDEX "email_messages_created_at_id" ON "email_messages" ("created_at" DESC, "id" DESC);

-- Expand–contract (M9): each domain's existing key becomes its ACTIVE DkimKey row. Idempotent:
-- the (domain_id, selector) unique key skips domains copied before. The old columns stay until
-- the follow-up migration after phase exit; until then the mailer keeps signing from them.
INSERT INTO "dkim_keys" ("id", "domain_id", "selector", "public_key", "encrypted_private_key", "status", "activated_at")
SELECT gen_random_uuid(), d."id", d."dkim_selector", d."dkim_public_key", d."encrypted_dkim_key", 'ACTIVE', d."created_at"
FROM "email_domains" d
ON CONFLICT ("domain_id", "selector") DO NOTHING;
