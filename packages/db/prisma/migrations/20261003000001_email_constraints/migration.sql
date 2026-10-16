-- Raw migration: rules Prisma cannot express for the Phase 7 email tables.

-- Outbox sweeper: finds orphaned QUEUED / DEFERRED messages by due time without scanning
-- the (much larger) SENT history.
CREATE INDEX "email_messages_due" ON "email_messages" ("next_attempt_at")
  WHERE "status" IN ('QUEUED', 'DEFERRED');

-- At most one default sending domain.
CREATE UNIQUE INDEX "email_domains_one_default" ON "email_domains" ("is_default")
  WHERE "is_default";

-- Reminder offsets (decision D9): 5 minutes … 7 days before the start, at most 5 of them.
-- Prisma creates scalar lists as nullable, so NOT NULL and "no NULL element" are checked here
-- (`5 <= ALL(...)` is NULL, not false, for a NULL element).
ALTER TABLE "event_type_settings"
  ADD CONSTRAINT "event_type_settings_reminder_offsets_valid" CHECK (
    "reminder_offsets_min" IS NOT NULL
    AND array_position("reminder_offsets_min", NULL) IS NULL
    AND cardinality("reminder_offsets_min") <= 5
    AND 5 <= ALL ("reminder_offsets_min")
    AND 10080 >= ALL ("reminder_offsets_min")
  );

ALTER TABLE "email_messages"
  ADD CONSTRAINT "email_messages_attempts" CHECK ("attempts" >= 0),
  ADD CONSTRAINT "email_messages_ics_method"
    CHECK ("ics_method" IS NULL OR "ics_method" IN ('REQUEST', 'CANCEL'));

ALTER TABLE "scheduled_jobs"
  ADD CONSTRAINT "scheduled_jobs_offset_positive" CHECK ("offset_minutes" > 0);
