-- Phase 12 M1: each group attendee joins with their own request, answers and reschedule count.

ALTER TABLE "attendees"
  ADD COLUMN "idempotency_key" TEXT,
  ADD COLUMN "request_hash" TEXT,
  ADD COLUMN "reschedule_count" INTEGER NOT NULL DEFAULT 0;

CREATE UNIQUE INDEX "attendees_idempotency_key_key" ON "attendees" ("idempotency_key");

ALTER TABLE "attendees"
  ADD CONSTRAINT "attendees_idempotency_pair"
    CHECK (("idempotency_key" IS NULL) = ("request_hash" IS NULL)),
  ADD CONSTRAINT "attendees_reschedule_count" CHECK ("reschedule_count" >= 0);

-- Answers belong to one attendee in a group session; one-on-one answers keep attendee_id NULL,
-- and NULLS NOT DISTINCT keeps them at one per question (PostgreSQL 15+).
ALTER TABLE "answers" ADD COLUMN "attendee_id" UUID;
ALTER TABLE "answers"
  ADD CONSTRAINT "answers_attendee_id_fkey" FOREIGN KEY ("attendee_id")
  REFERENCES "attendees" ("id") ON DELETE CASCADE ON UPDATE CASCADE;

DROP INDEX "answers_booking_id_question_id_key";
CREATE UNIQUE INDEX "answers_booking_question_attendee"
  ON "answers" ("booking_id", "question_id", "attendee_id") NULLS NOT DISTINCT;
CREATE INDEX "answers_booking_id_idx" ON "answers" ("booking_id");
CREATE INDEX "answers_attendee_id_idx" ON "answers" ("attendee_id");
